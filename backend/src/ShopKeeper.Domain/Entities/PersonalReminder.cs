namespace ShopKeeper.Domain.Entities;

using ShopKeeper.Domain.Common;

/// <summary>
/// Offline-edition-only (see LocalAppSettings' doc comment for why offline-only entities still
/// live in this shared project): a one-off reminder the single local owner sets for themselves -
/// "restock sugar on Friday" - surfaced as a real Notification row (and, in the offline build, an
/// OS toast) once DueAt passes. Deliberately not a recurring/cron concept: TriggeredAt is set once
/// and the row is simply never fired again, there is no "every day at 9am" scheduling here - that
/// is what the separate daily restock reminder (OfflineReminderRunner) already covers.
/// </summary>
public class PersonalReminder : BaseEntity, ITenantEntity
{
    public Guid BusinessId { get; set; }
    public Business Business { get; set; } = default!;

    public Guid UserId { get; set; }
    public User User { get; set; } = default!;

    public string Message { get; set; } = default!;
    public DateTimeOffset DueAt { get; set; }

    /// <summary>Null until OfflineReminderRunner fires the notification for this row - a reminder
    /// is only ever triggered once, so this doubles as both "has this fired" and "when."</summary>
    public DateTimeOffset? TriggeredAt { get; set; }
}
