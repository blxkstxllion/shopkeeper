namespace ShopKeeper.Api.Tests.LocalEdition;

using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using ShopKeeper.Api.Tests.TestHelpers;
using ShopKeeper.Application.Common.Exceptions;
using ShopKeeper.Application.Common.Services;
using ShopKeeper.Application.LocalEdition.Commands;
using ShopKeeper.Application.LocalEdition.Queries;
using ShopKeeper.Infrastructure.BackgroundJobs;
using ShopKeeper.Infrastructure.Identity;
using static ShopKeeper.Api.Tests.LocalEdition.TestReminderClock;

public class PersonalReminderTests : IDisposable
{
    private readonly SqliteTestDatabase _db = new();
    private readonly BcryptPasswordHasher _hasher = new();
    private readonly JwtTokenService _jwt = new(Options.Create(PosTestFixture.JwtTestSettings));

    [Fact]
    public async Task Create_PersistsAndReturnsFutureReminder()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dueAt = DateTimeOffset.UtcNow.AddDays(1);

        var dto = await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock sugar", dueAt), CancellationToken.None);

        Assert.False(dto.Triggered);
        Assert.Equal("Restock sugar", dto.Message);
        var row = await context.PersonalReminders.SingleAsync();
        Assert.Equal(owner.UserId, row.UserId);
        Assert.Equal(seeded.BusinessId, row.BusinessId);
        Assert.Null(row.TriggeredAt);
    }

    [Theory]
    [InlineData("", "future")]
    [InlineData("Valid message", "past")]
    public void Validator_RejectsEmptyMessageOrPastDueDate(string message, string when)
    {
        var dueAt = when == "future" ? DateTimeOffset.UtcNow.AddHours(1) : DateTimeOffset.UtcNow.AddHours(-1);
        var result = new CreatePersonalReminderCommandValidator().Validate(new CreatePersonalReminderCommand(message, dueAt));

        Assert.False(result.IsValid);
    }

    [Fact]
    public async Task Get_OnlyReturnsCallingUsersReminders_OrderedBySoonestDue()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);

        await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Later", DateTimeOffset.UtcNow.AddDays(2)), CancellationToken.None);
        await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Sooner", DateTimeOffset.UtcNow.AddDays(1)), CancellationToken.None);

        // Someone else's reminder (different user, same business) must never show up here.
        var otherUser = new TestCurrentUserService { UserId = Guid.NewGuid(), BusinessId = seeded.BusinessId, IsOwner = true };
        context.Users.Add(new ShopKeeper.Domain.Entities.User
        {
            Id = otherUser.UserId!.Value,
            Email = "other@shop.test",
            PasswordHash = "x",
            FirstName = "O",
            LastName = "T",
            IsEmailVerified = true,
        });
        await context.SaveChangesAsync(CancellationToken.None);
        await new CreatePersonalReminderCommandHandler(context, otherUser).Handle(
            new CreatePersonalReminderCommand("Not mine", DateTimeOffset.UtcNow.AddDays(1)), CancellationToken.None);

        var results = await new GetPersonalRemindersQueryHandler(context, owner).Handle(
            new GetPersonalRemindersQuery(), CancellationToken.None);

        Assert.Equal(2, results.Count);
        Assert.Equal("Sooner", results[0].Message);
        Assert.Equal("Later", results[1].Message);
    }

    [Fact]
    public async Task Delete_OwnReminder_RemovesRow()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);

        var dto = await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock", DateTimeOffset.UtcNow.AddDays(1)), CancellationToken.None);

        await new DeletePersonalReminderCommandHandler(context, owner).Handle(
            new DeletePersonalReminderCommand(dto.Id), CancellationToken.None);

        Assert.Empty(await context.PersonalReminders.ToListAsync());
    }

    [Fact]
    public async Task Delete_SomeoneElsesReminder_ThrowsNotFound()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);

        var dto = await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock", DateTimeOffset.UtcNow.AddDays(1)), CancellationToken.None);

        var intruder = new TestCurrentUserService { UserId = Guid.NewGuid(), BusinessId = seeded.BusinessId, IsOwner = true };

        await Assert.ThrowsAsync<NotFoundException>(() =>
            new DeletePersonalReminderCommandHandler(context, intruder).Handle(
                new DeletePersonalReminderCommand(dto.Id), CancellationToken.None));
    }

    public void Dispose() => _db.Dispose();
}

internal static class TestReminderClock
{
    /// <summary>AppDbContext.StampTimestamps always stamps CreatedAt with the real wall clock on
    /// insert, regardless of whatever simulated `now` a test passes into the runner's logic -
    /// there is no hook to override it. These tests need a Notification's CreatedAt to reflect
    /// the *simulated* send time (a fixed date, so the dedup-by-local-calendar-day check is
    /// deterministic no matter what the real wall-clock date happens to be when the suite runs),
    /// so this forces it directly after the fact. Safe to do: StampTimestamps only touches
    /// CreatedAt on an Added entry, never on a Modified one, so this edit survives the handler's
    /// own SaveChangesAsync calls.</summary>
    public static async Task BackdateDailyReminderNotificationAsync(ShopKeeper.Infrastructure.Persistence.AppDbContext context, DateTimeOffset sentAt)
    {
        var notification = await context.Notifications.SingleAsync(n => n.Type == "DailyRestockReminder");
        notification.CreatedAt = sentAt;
        await context.SaveChangesAsync(CancellationToken.None);
    }
}

public class OfflineReminderRunnerTests : IDisposable
{
    private readonly SqliteTestDatabase _db = new();
    private readonly BcryptPasswordHasher _hasher = new();
    private readonly JwtTokenService _jwt = new(Options.Create(PosTestFixture.JwtTestSettings));

    [Fact]
    public async Task RunPersonalRemindersAsync_PastDueReminder_FiresNotificationAndMarksTriggered()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        var reminder = await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock sugar", DateTimeOffset.UtcNow.AddMinutes(1)), CancellationToken.None);

        // "Due" is relative to whatever `now` the runner is given, not real wall-clock time -
        // pass a `now` a few minutes past the reminder's DueAt instead of waiting for real time
        // to pass.
        var changed = await OfflineReminderRunner.RunPersonalRemindersAsync(
            context, dispatcher, DateTimeOffset.UtcNow.AddMinutes(5), CancellationToken.None);
        await context.SaveChangesAsync(CancellationToken.None);

        Assert.True(changed);
        var row = await context.PersonalReminders.SingleAsync(r => r.Id == reminder.Id);
        Assert.NotNull(row.TriggeredAt);
        var notification = await context.Notifications.SingleAsync(n => n.Type == "PersonalReminder");
        Assert.Equal("Restock sugar", notification.Message);
        Assert.Equal(owner.UserId, notification.UserId);
    }

    [Fact]
    public async Task RunPersonalRemindersAsync_NotYetDue_DoesNothing()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock sugar", DateTimeOffset.UtcNow.AddDays(1)), CancellationToken.None);

        var changed = await OfflineReminderRunner.RunPersonalRemindersAsync(
            context, dispatcher, DateTimeOffset.UtcNow, CancellationToken.None);

        Assert.False(changed);
        Assert.Empty(await context.Notifications.Where(n => n.Type == "PersonalReminder").ToListAsync());
    }

    [Fact]
    public async Task RunPersonalRemindersAsync_AlreadyTriggered_NeverFiresTwice()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        await new CreatePersonalReminderCommandHandler(context, owner).Handle(
            new CreatePersonalReminderCommand("Restock sugar", DateTimeOffset.UtcNow.AddMinutes(1)), CancellationToken.None);

        var firstRun = DateTimeOffset.UtcNow.AddMinutes(5);
        await OfflineReminderRunner.RunPersonalRemindersAsync(context, dispatcher, firstRun, CancellationToken.None);
        await context.SaveChangesAsync(CancellationToken.None);

        // A second tick at a later `now` must not notify again - TriggeredAt being set is what
        // keeps a one-off reminder one-off.
        var secondRunChanged = await OfflineReminderRunner.RunPersonalRemindersAsync(
            context, dispatcher, firstRun.AddHours(1), CancellationToken.None);

        Assert.False(secondRunChanged);
        Assert.Single(await context.Notifications.Where(n => n.Type == "PersonalReminder").ToListAsync());
    }

    [Fact]
    public async Task RunDailyRestockReminderAsync_BeforeSixPmLocalTime_DoesNothing()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        // Ghana (the seeded business's country) is UTC+0 - noon UTC is unambiguously "before 6pm
        // local" regardless of whatever real wall-clock time the test actually runs at.
        var noonUtc = new DateTimeOffset(2026, 6, 15, 12, 0, 0, TimeSpan.Zero);

        var changed = await OfflineReminderRunner.RunDailyRestockReminderAsync(context, dispatcher, noonUtc, CancellationToken.None);

        Assert.False(changed);
        Assert.Empty(await context.Notifications.Where(n => n.Type == "DailyRestockReminder").ToListAsync());
    }

    [Fact]
    public async Task RunDailyRestockReminderAsync_AfterSixPmLocalTime_FiresOnceThenSkipsSameDay()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        var sevenPmUtc = new DateTimeOffset(2026, 6, 15, 19, 0, 0, TimeSpan.Zero);

        var firstTick = await OfflineReminderRunner.RunDailyRestockReminderAsync(context, dispatcher, sevenPmUtc, CancellationToken.None);
        await context.SaveChangesAsync(CancellationToken.None);
        Assert.True(firstTick);
        Assert.Single(await context.Notifications.Where(n => n.Type == "DailyRestockReminder").ToListAsync());
        await BackdateDailyReminderNotificationAsync(context, sevenPmUtc);

        // A later tick the same local day (e.g. the next poll 15 minutes later) must not send a
        // second nudge.
        var secondTick = await OfflineReminderRunner.RunDailyRestockReminderAsync(
            context, dispatcher, sevenPmUtc.AddMinutes(15), CancellationToken.None);

        Assert.False(secondTick);
        Assert.Single(await context.Notifications.Where(n => n.Type == "DailyRestockReminder").ToListAsync());
    }

    [Fact]
    public async Task RunDailyRestockReminderAsync_NextCalendarDayAfterSixPm_FiresAgain()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        var day1 = new DateTimeOffset(2026, 6, 15, 19, 0, 0, TimeSpan.Zero);
        await OfflineReminderRunner.RunDailyRestockReminderAsync(context, dispatcher, day1, CancellationToken.None);
        await context.SaveChangesAsync(CancellationToken.None);
        await BackdateDailyReminderNotificationAsync(context, day1);

        var day2 = day1.AddDays(1);
        var changed = await OfflineReminderRunner.RunDailyRestockReminderAsync(context, dispatcher, day2, CancellationToken.None);
        await context.SaveChangesAsync(CancellationToken.None);

        Assert.True(changed);
        Assert.Equal(2, await context.Notifications.Where(n => n.Type == "DailyRestockReminder").CountAsync());
    }

    [Fact]
    public async Task RunDailyRestockReminderAsync_NoBusinessYet_DoesNothing()
    {
        var context = _db.CreateContext(new TestCurrentUserService());
        var dispatcher = new NotificationDispatcher(context);

        var changed = await OfflineReminderRunner.RunDailyRestockReminderAsync(
            context, dispatcher, DateTimeOffset.UtcNow, CancellationToken.None);

        Assert.False(changed);
    }

    public void Dispose() => _db.Dispose();
}
