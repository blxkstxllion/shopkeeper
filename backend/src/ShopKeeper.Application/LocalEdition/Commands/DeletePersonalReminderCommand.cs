namespace ShopKeeper.Application.LocalEdition.Commands;

using MediatR;
using Microsoft.EntityFrameworkCore;
using ShopKeeper.Application.Common.Exceptions;
using ShopKeeper.Application.Common.Extensions;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Domain.Entities;

public record DeletePersonalReminderCommand(Guid Id) : IRequest;

public class DeletePersonalReminderCommandHandler(IAppDbContext db, ICurrentUserService currentUser)
    : IRequestHandler<DeletePersonalReminderCommand>
{
    public async Task Handle(DeletePersonalReminderCommand request, CancellationToken cancellationToken)
    {
        var userId = currentUser.RequireUserId();

        // Scoped to this user's own reminder, not just the tenant - same reasoning as
        // MarkNotificationReadCommand: this is personal data, not something any other owner on
        // the same business should be able to delete or even confirm exists.
        var reminder = await db.PersonalReminders
            .FirstOrDefaultAsync(r => r.Id == request.Id && r.UserId == userId, cancellationToken)
            ?? throw new NotFoundException(nameof(PersonalReminder), request.Id);

        db.PersonalReminders.Remove(reminder);
        await db.SaveChangesAsync(cancellationToken);
    }
}
