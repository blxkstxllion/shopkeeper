namespace ShopKeeper.Api.Local;

using ShopKeeper.Application.Common.Interfaces;

public class OfflineEditionInfo : IEditionInfo
{
    public bool IsOfflineEdition => true;
}
