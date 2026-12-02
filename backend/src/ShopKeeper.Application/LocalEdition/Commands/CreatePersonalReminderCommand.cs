namespace ShopKeeper.Application.LocalEdition.Commands;

using FluentValidation;
using MediatR;
using ShopKeeper.Application.Common.Extensions;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Application.LocalEdition.Dtos;
using ShopKeeper.Domain.Entities;

/// <summary>Offline-edition-only (see PersonalReminder's doc comment). No permission check, just
/// RequireUserId/RequireBusinessId - this is the single local owner's own note to themselves, not
/// a business-wide capability worth a Permission row and the RolePermission seed migration that'd
/// come with it (see MarkNotificationReadCommand for the same reasoning on user-scoped data).</summary>
public record CreatePersonalReminderCommand(string Message, DateTimeOffset DueAt) : IRequest<PersonalReminderDto>;

public class CreatePersonalReminderCommandValidator : AbstractValidator<CreatePersonalReminderCommand>
{
    public CreatePersonalReminderCommandValidator()
    {
        RuleFor(x => x.Message).NotEmpty().MaximumLength(500);
        RuleFor(x => x.DueAt).GreaterThan(DateTimeOffset.UtcNow).WithMessage("Reminder must be set for a future time.");
    }
}

public class CreatePersonalReminderCommandHandler(IAppDbContext db, ICurrentUserService currentUser)
    : IRequestHandler<CreatePersonalReminderCommand, PersonalReminderDto>
{
    public async Task<PersonalReminderDto> Handle(CreatePersonalReminderCommand request, CancellationToken cancellationToken)
    {
        var reminder = new PersonalReminder
        {
            BusinessId = currentUser.RequireBusinessId(),
            UserId = currentUser.RequireUserId(),
            Message = request.Message.Trim(),
            DueAt = request.DueAt,
        };
        db.PersonalReminders.Add(reminder);
        await db.SaveChangesAsync(cancellationToken);

        return new PersonalReminderDto(reminder.Id, reminder.Message, reminder.DueAt, Triggered: false);
    }
}
