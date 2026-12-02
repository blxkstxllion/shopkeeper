namespace ShopKeeper.Application.LocalEdition.Dtos;

public record LocalStatusDto(bool SetupCompleted, string? StoreName);

public record PersonalReminderDto(Guid Id, string Message, DateTimeOffset DueAt, bool Triggered);
