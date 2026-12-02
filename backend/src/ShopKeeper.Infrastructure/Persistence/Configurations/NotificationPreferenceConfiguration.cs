namespace ShopKeeper.Infrastructure.Persistence.Configurations;

using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ShopKeeper.Domain.Entities;

public class NotificationPreferenceConfiguration : IEntityTypeConfiguration<NotificationPreference>
{
    public void Configure(EntityTypeBuilder<NotificationPreference> builder)
    {
        builder.ToTable("NotificationPreferences");
        builder.HasIndex(p => new { p.BusinessId, p.UserId }).IsUnique();

        // Without an explicit SQL-level default, EF's migration generator defaults new bool
        // columns to false regardless of the CLR property initializer - which would silently
        // mute these two types for every pre-existing preference row (anyone who had already
        // muted something else) the moment this migration ran, contradicting the "no row / an
        // unset flag means enabled" rule the rest of this entity and NotificationDispatcher
        // both rely on.
        builder.Property(p => p.NotifyOnDailyReminder).HasDefaultValue(true);
        builder.Property(p => p.NotifyOnPersonalReminder).HasDefaultValue(true);

        builder.HasOne(p => p.User).WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
    }
}
