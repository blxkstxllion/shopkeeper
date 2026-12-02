namespace ShopKeeper.Application.Notifications.Dtos;

public record NotificationPreferenceDto(
    bool NotifyOnJoinRequest, bool NotifyOnLowStock, bool NotifyOnDailyReminder, bool NotifyOnPersonalReminder);
