namespace ShopKeeper.Api.Tests.Inventory;

using Microsoft.Extensions.Options;
using ShopKeeper.Api.Tests.TestHelpers;
using ShopKeeper.Application.Common.Services;
using ShopKeeper.Application.Inventory.Commands;
using ShopKeeper.Application.Inventory.Queries;
using ShopKeeper.Application.Products.Commands;
using ShopKeeper.Infrastructure.Identity;

/// <summary>Reproduces a real incident, same root cause as GetSalesQueryTests: this query ordered
/// and paginated server-side against a DateTimeOffset column, which the SQLite provider can't
/// translate ORDER BY on at all - threw InvalidOperationException on every call, untested until
/// now (no prior test exercised this query at all).</summary>
public class GetInventoryTransactionsQueryTests : IDisposable
{
    private readonly SqliteTestDatabase _db = new();
    private readonly BcryptPasswordHasher _hasher = new();
    private readonly JwtTokenService _jwt = new(Options.Create(PosTestFixture.JwtTestSettings));

    [Fact]
    public async Task Handle_PaginatesWithoutThrowing_AgainstRealSqlite()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        var product = await new CreateProductCommandHandler(context, owner, new PlanLimitService(context)).Handle(
            new CreateProductCommand("Widget", "SKU-TXN", null, null, null, null, 10m, 6m, 5, true, 20, seeded.BranchId),
            CancellationToken.None);

        for (var i = 0; i < 3; i++)
        {
            await new AdjustStockCommandHandler(context, owner, dispatcher).Handle(
                new AdjustStockCommand(product.Id, seeded.BranchId, 1, "Restock"), CancellationToken.None);
        }

        var result = await new GetInventoryTransactionsQueryHandler(context, owner).Handle(
            new GetInventoryTransactionsQuery(null, null, Page: 1, PageSize: 2), CancellationToken.None);

        // 1 from CreateProduct's initial stock + 3 adjustments = 4.
        Assert.Equal(4, result.TotalCount);
        Assert.Equal(2, result.Items.Count);
    }

    [Fact]
    public async Task Handle_OrdersMostRecentFirst()
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);
        var dispatcher = new NotificationDispatcher(context);

        var product = await new CreateProductCommandHandler(context, owner, new PlanLimitService(context)).Handle(
            new CreateProductCommand("Widget", "SKU-TXN-ORDER", null, null, null, null, 10m, 6m, 5, true, 20, seeded.BranchId),
            CancellationToken.None);

        for (var i = 0; i < 3; i++)
        {
            await new AdjustStockCommandHandler(context, owner, dispatcher).Handle(
                new AdjustStockCommand(product.Id, seeded.BranchId, 1, "Restock"), CancellationToken.None);
        }

        var result = await new GetInventoryTransactionsQueryHandler(context, owner).Handle(
            new GetInventoryTransactionsQuery(null, null, Page: 1, PageSize: 10), CancellationToken.None);

        var createdAtDescending = result.Items.Select(i => i.CreatedAt).ToList();
        Assert.Equal(createdAtDescending.OrderByDescending(c => c).ToList(), createdAtDescending);
    }

    public void Dispose() => _db.Dispose();
}
