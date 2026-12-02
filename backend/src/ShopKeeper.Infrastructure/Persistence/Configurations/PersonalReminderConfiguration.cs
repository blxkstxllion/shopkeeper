namespace ShopKeeper.Infrastructure.Persistence.Configurations;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShopKeeper.Domain.Entities;

public class PersonalReminderConfiguration : IEntityTypeConfiguration<PersonalReminder>
{
    public void Configure(EntityTypeBuilder<PersonalReminder> builder)
    {
        builder.ToTable("PersonalReminders");
        // OfflineReminderRunner's poll scans exactly this shape: not-yet-triggered rows, ordered
        // by when they're due.
        builder.HasIndex(r => new { r.UserId, r.TriggeredAt, r.DueAt });
        builder.Property(r => r.Message).HasMaxLength(500).IsRequired();

        builder.HasOne(r => r.User).WithMany().HasForeignKey(r => r.UserId).OnDelete(DeleteBehavior.Cascade);
    }
}
