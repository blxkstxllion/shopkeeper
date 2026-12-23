namespace ShopKeeper.Application.Feedback.Commands;

using FluentValidation;
using MediatR;
using Microsoft.EntityFrameworkCore;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Domain.Enums;

/// <summary>Reachable with no authentication: the Offline Edition has no account/JWT at all, so
/// this can't require one the way every other write in the app does. BusinessContext is enriched
/// below only when the caller happens to carry a valid JWT (a logged-in SaaS user) - Source is a
/// client-supplied label ("saas"/"offline") purely for the operator reading the resulting email,
/// not a security-relevant value.</summary>
public record SubmitFeedbackCommand(
    FeedbackType Type, string Message, string? ContactEmail, string Source, string? AppVersion = null) : IRequest;

public class SubmitFeedbackCommandValidator : AbstractValidator<SubmitFeedbackCommand>
{
    public SubmitFeedbackCommandValidator()
    {
        RuleFor(x => x.Message).NotEmpty().MaximumLength(2000);
        RuleFor(x => x.ContactEmail).EmailAddress().When(x => !string.IsNullOrWhiteSpace(x.ContactEmail));
        RuleFor(x => x.Source).NotEmpty().MaximumLength(50);
        // Null for the SaaS web app (continuously deployed, no single "version" to report) -
        // only populated by the Tauri-shelled editions, which is why this is optional.
        RuleFor(x => x.AppVersion).MaximumLength(50);
    }
}

public class SubmitFeedbackCommandHandler(IAppDbContext db, ICurrentUserService currentUser, IEmailSender emailSender)
    : IRequestHandler<SubmitFeedbackCommand>
{
    public async Task Handle(SubmitFeedbackCommand request, CancellationToken cancellationToken)
    {
        string? businessContext = null;
        if (currentUser.BusinessId is { } businessId)
        {
            // IgnoreQueryFilters: a plain lookup-by-id of the caller's own already-trusted
            // BusinessId (from their own JWT), not a cross-tenant query - same category as
            // TokenIssuer's own justified use.
            var businessName = await db.Businesses.IgnoreQueryFilters()
                .Where(b => b.Id == businessId)
                .Select(b => b.Name)
                .FirstOrDefaultAsync(cancellationToken);
            if (businessName is not null)
            {
                businessContext = businessName;
            }
        }

        await emailSender.SendFeedbackAsync(
            request.Type, request.Message.Trim(), request.ContactEmail, businessContext, request.Source,
            request.AppVersion, cancellationToken);
    }
}
