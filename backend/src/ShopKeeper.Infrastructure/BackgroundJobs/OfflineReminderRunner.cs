namespace ShopKeeper.Infrastructure.BackgroundJobs;

using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Application.Common.Services;
using ShopKeeper.Application.Reports;
using ShopKeeper.Domain.Entities;

/// <summary>
/// Offline-edition-only (see Program.cs: only ShopKeeper.Api.Local registers this as a hosted
/// service - the SaaS build never instantiates it at all, unlike ScheduledReportRunner which runs
/// unconditionally in both). Polls for two things every tick: personal reminders whose DueAt has
/// passed, and whether today's daily restock nudge has already gone out. Same "polling over a job
/// queue library" reasoning as ScheduledReportRunner - this is a single-user, single-business
/// process, there is no real volume to justify more than a timer loop.
///
/// CheckInterval is shorter than ScheduledReportRunner's hourly tick (15 min vs 60): a personal
/// reminder has a specific time the user actually chose ("remind me at 2pm"), so being off by up
/// to an hour would be a far more noticeable miss than a daily/weekly/monthly report running a
/// bit late.
/// </summary>
public class OfflineReminderRunner(IServiceScopeFactory scopeFactory, ILogger<OfflineReminderRunner> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromMinutes(15);

    /// <summary>Chosen to land after a typical shop's closing time without being so late the
    /// owner's already asleep - there's no per-business configuration for this, the offline
    /// edition has no settings UI concept finer than the preference mute toggle.</summary>
    private static readonly TimeSpan DailyReminderLocalTime = TimeSpan.FromHours(18);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await RunDueRemindersAsync(stoppingToken);
            }
            catch (Exception ex)
            {
                // One bad tick must never kill the whole loop - the next tick tries again.
                logger.LogError(ex, "OfflineReminderRunner tick failed");
            }

            try
            {
                await Task.Delay(CheckInterval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                // Normal shutdown.
            }
        }
    }

    internal async Task RunDueRemindersAsync(CancellationToken ct)
    {
        using var scope = scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IAppDbContext>();
        var dispatcher = scope.ServiceProvider.GetRequiredService<NotificationDispatcher>();

        var now = DateTimeOffset.UtcNow;
        var changed = false;

        changed |= await RunPersonalRemindersAsync(db, dispatcher, now, ct);
        changed |= await RunDailyRestockReminderAsync(db, dispatcher, now, ct);

        if (changed)
        {
            await db.SaveChangesAsync(ct);
        }
    }

    /// <summary>No request is active here (this is a hosted service, not a controller action), so
    /// the normal tenant query filter would just silently return zero rows - same reasoning
    /// ScheduledReportRunner's doc comment gives for IgnoreQueryFilters. There is exactly one
    /// business in this edition in practice, but this scans for "any due reminder, whoever it
    /// belongs to" rather than assuming that. Internal (not private), taking `now` as a plain
    /// parameter rather than reading the clock itself, specifically so tests can drive both
    /// branches deterministically instead of depending on real wall-clock time - same pattern as
    /// ScheduledReportRunner.RunDueReportsAsync.</summary>
    internal static async Task<bool> RunPersonalRemindersAsync(
        IAppDbContext db, NotificationDispatcher dispatcher, DateTimeOffset now, CancellationToken ct)
    {
        // Materialize then filter client-side: the SQLite provider this edition actually runs on
        // can't translate a DateTimeOffset comparison server-side (same constraint
        // ScheduledReportRunner's doc comment documents). Personal reminders are a handful of
        // rows for a single user, never a real volume concern.
        var pending = await db.PersonalReminders.IgnoreQueryFilters()
            .Where(r => r.TriggeredAt == null)
            .ToListAsync(ct);

        var due = pending.Where(r => r.DueAt <= now).ToList();
        if (due.Count == 0) return false;

        foreach (var reminder in due)
        {
            await dispatcher.NotifyOwnersAsync(
                reminder.BusinessId, "PersonalReminder", "Reminder", reminder.Message, link: null, ct);
            reminder.TriggeredAt = now;
        }

        return true;
    }

    internal static async Task<bool> RunDailyRestockReminderAsync(
        IAppDbContext db, NotificationDispatcher dispatcher, DateTimeOffset now, CancellationToken ct)
    {
        // Setup not completed yet (no business exists) is the common case on a fresh install -
        // nothing to remind anyone about.
        var business = await db.Businesses.FirstOrDefaultAsync(ct);
        if (business is null) return false;

        var tz = ScheduledReportScheduling.ResolveTimeZone(business.TimeZone);
        var localNow = TimeZoneInfo.ConvertTime(now, tz);
        if (localNow.TimeOfDay < DailyReminderLocalTime) return false;

        var today = DateOnly.FromDateTime(localNow.DateTime);

        // Materialize then order/filter in memory: the SQLite provider this edition actually
        // runs on can't translate ORDER BY on a DateTimeOffset column (same constraint
        // GetDashboardSummaryQuery's doc comment documents) - this column only ever accumulates
        // one row per day the app has been used, so loading every CreatedAt is cheap regardless.
        var sentAtTimestamps = await db.Notifications.IgnoreQueryFilters()
            .Where(n => n.BusinessId == business.Id && n.Type == "DailyRestockReminder")
            .Select(n => n.CreatedAt)
            .ToListAsync(ct);

        if (sentAtTimestamps.Count > 0)
        {
            var lastSentAt = sentAtTimestamps.Max();
            var lastSentLocalDate = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(lastSentAt, tz).DateTime);
            if (lastSentLocalDate == today) return false;
        }

        await dispatcher.NotifyOwnersAsync(
            business.Id,
            "DailyRestockReminder",
            "Update today's stock",
            "Don't forget to record today's sales and restock anything running low before you close up.",
            link: "/app/inventory",
            ct);

        return true;
    }
}
