namespace ShopKeeper.Application.Common.Interfaces;

/// <summary>Lets Application-layer code (e.g. PlanLimitService) branch on which edition is
/// running without depending on ASP.NET Core/configuration types directly - this project's
/// boundary rule is Domain + abstractions only, nothing else (see CLAUDE.md). Default
/// registration always reports false (see Infrastructure/DependencyInjection.cs); only
/// ShopKeeper.Api.Local's own Program.cs overrides it to true, same "last registration for a
/// singleton wins" pattern ILocalIdentityCache already uses.</summary>
public interface IEditionInfo
{
    bool IsOfflineEdition { get; }
}
