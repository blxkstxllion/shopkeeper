namespace ShopKeeper.Application.LocalEdition.Queries;

using MediatR;
using Microsoft.EntityFrameworkCore;
using ShopKeeper.Application.Common.Extensions;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Application.LocalEdition.Dtos;

/// <summary>Offline-edition-only. Returns every reminder the current user has set, soonest-due
/// first, regardless of whether it has already fired - the frontend distinguishes upcoming from
/// past via Triggered rather than this query silently dropping rows, so "did my reminder actually
/// go off" stays answerable from the same list.</summary>
public record GetPersonalRemindersQuery : IRequest<IReadOnlyList<PersonalReminderDto>>;

public class GetPersonalRemindersQueryHandler(IAppDbContext db, ICurrentUserService currentUser)
    : IRequestHandler<GetPersonalRemindersQuery, IReadOnlyList<PersonalReminderDto>>
{
    public async Task<IReadOnlyList<PersonalReminderDto>> Handle(GetPersonalRemindersQuery request, CancellationToken cancellationToken)
    {
        var userId = currentUser.RequireUserId();

        // Order client-side: the SQLite provider this edition actually runs on can't translate
        // ORDER BY on a DateTimeOffset column (same constraint GetDashboardSummaryQuery's doc
        // comment documents) - a single user's reminders are never a real volume concern.
        var reminders = await db.PersonalReminders.Where(r => r.UserId == userId).ToListAsync(cancellationToken);

        return reminders
            .OrderBy(r => r.DueAt)
            .Select(r => new PersonalReminderDto(r.Id, r.Message, r.DueAt, r.TriggeredAt != null))
            .ToList();
    }
}
