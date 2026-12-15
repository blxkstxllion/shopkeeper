namespace ShopKeeper.Api.Tests.Feedback;

using ShopKeeper.Api.Tests.TestHelpers;
using ShopKeeper.Application.Feedback.Commands;
using ShopKeeper.Domain.Enums;
using ShopKeeper.Infrastructure.Identity;

public class SubmitFeedbackCommandTests : IDisposable
{
    private readonly SqliteTestDatabase _db = new();
    private readonly BcryptPasswordHasher _hasher = new();
    private readonly JwtTokenService _jwt = new(Microsoft.Extensions.Options.Options.Create(PosTestFixture.JwtTestSettings));

    [Fact]
    public async Task Handle_AuthenticatedCaller_EnrichesEmailWithBusinessName()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var emailSender = new TestEmailSender();

        await new SubmitFeedbackCommandHandler(context, owner, emailSender).Handle(
            new SubmitFeedbackCommand(FeedbackType.Bug, "The receipt printer button does nothing.", null, "saas"),
            CancellationToken.None);

        Assert.NotNull(emailSender.LastFeedback);
        var (type, message, contactEmail, businessContext, source, _) = emailSender.LastFeedback.Value;
        Assert.Equal(FeedbackType.Bug, type);
        Assert.Equal("The receipt printer button does nothing.", message);
        Assert.Null(contactEmail);
        Assert.Equal("Ama's Shop", businessContext);
        Assert.Equal("saas", source);
    }

    [Fact]
    public async Task Handle_AnonymousCaller_SendsWithNullBusinessContext()
    {
        // The Offline Edition has no account/JWT at all - TestCurrentUserService with nothing
        // set reproduces that: BusinessId is null exactly like an unauthenticated request.
        var context = _db.CreateContext(new TestCurrentUserService());
        var emailSender = new TestEmailSender();

        await new SubmitFeedbackCommandHandler(context, new TestCurrentUserService(), emailSender).Handle(
            new SubmitFeedbackCommand(FeedbackType.Suggestion, "Add a dark mode toggle.", "me@example.com", "offline"),
            CancellationToken.None);

        Assert.NotNull(emailSender.LastFeedback);
        var (type, message, contactEmail, businessContext, source, _) = emailSender.LastFeedback.Value;
        Assert.Equal(FeedbackType.Suggestion, type);
        Assert.Equal("Add a dark mode toggle.", message);
        Assert.Equal("me@example.com", contactEmail);
        Assert.Null(businessContext);
        Assert.Equal("offline", source);
    }

    [Fact]
    public async Task Handle_PassesAppVersionThroughToEmailSender()
    {
        var context = _db.CreateContext(new TestCurrentUserService());
        var emailSender = new TestEmailSender();

        await new SubmitFeedbackCommandHandler(context, new TestCurrentUserService(), emailSender).Handle(
            new SubmitFeedbackCommand(FeedbackType.Bug, "Crashes on save.", null, "android", "1.2.0"),
            CancellationToken.None);

        Assert.Equal("1.2.0", emailSender.LastFeedback!.Value.AppVersion);
    }

    [Fact]
    public async Task Handle_NoAppVersionSupplied_PassesNullThrough()
    {
        var context = _db.CreateContext(new TestCurrentUserService());
        var emailSender = new TestEmailSender();

        await new SubmitFeedbackCommandHandler(context, new TestCurrentUserService(), emailSender).Handle(
            new SubmitFeedbackCommand(FeedbackType.Bug, "A valid message", null, "saas"), CancellationToken.None);

        Assert.Null(emailSender.LastFeedback!.Value.AppVersion);
    }

    [Fact]
    public async Task Handle_TrimsWhitespaceFromMessage()
    {
        var context = _db.CreateContext(new TestCurrentUserService());
        var emailSender = new TestEmailSender();

        await new SubmitFeedbackCommandHandler(context, new TestCurrentUserService(), emailSender).Handle(
            new SubmitFeedbackCommand(FeedbackType.Bug, "  extra spaces  ", null, "offline"), CancellationToken.None);

        Assert.Equal("extra spaces", emailSender.LastFeedback!.Value.Message);
    }

    public void Dispose() => _db.Dispose();
}

public class SubmitFeedbackCommandValidatorTests
{
    private readonly SubmitFeedbackCommandValidator _validator = new();

    [Fact]
    public void Validate_EmptyMessage_IsInvalid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Bug, "", null, "offline"));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validate_MessageOverMaxLength_IsInvalid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Bug, new string('a', 2001), null, "offline"));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validate_InvalidContactEmail_IsInvalid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Bug, "A valid message", "not-an-email", "offline"));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validate_NoContactEmail_IsValid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Suggestion, "A valid message", null, "offline"));
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Validate_EmptySource_IsInvalid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Bug, "A valid message", null, ""));
        Assert.False(result.IsValid);
    }

    [Fact]
    public void Validate_NoAppVersion_IsValid()
    {
        var result = _validator.Validate(new SubmitFeedbackCommand(FeedbackType.Bug, "A valid message", null, "saas"));
        Assert.True(result.IsValid);
    }

    [Fact]
    public void Validate_AppVersionOverMaxLength_IsInvalid()
    {
        var result = _validator.Validate(
            new SubmitFeedbackCommand(FeedbackType.Bug, "A valid message", null, "offline", new string('1', 51)));
        Assert.False(result.IsValid);
    }
}
