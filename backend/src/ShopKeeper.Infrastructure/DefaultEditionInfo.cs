namespace ShopKeeper.Infrastructure;

using ShopKeeper.Application.Common.Interfaces;

/// <summary>Registered unconditionally by AddInfrastructure, same reasoning as
/// NoOpLocalIdentityCache: MediatR's assembly scan wires up every Application-layer handler
/// (including ones that depend on IEditionInfo) in every host, not just ShopKeeper.Api.Local, so
/// something has to satisfy this service type even where it's always false. ShopKeeper.Api.Local's
/// own Program.cs registers a true-returning implementation after AddInfrastructure runs, which
/// wins as the last registration for the same service type.</summary>
public class DefaultEditionInfo : IEditionInfo
{
    public bool IsOfflineEdition => false;
}
