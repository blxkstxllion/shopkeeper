namespace ShopKeeper.Api.Tests.Sales;

using Microsoft.Extensions.Options;
using ShopKeeper.Api.Tests.TestHelpers;
using ShopKeeper.Application.Common.Services;
using ShopKeeper.Application.Products.Commands;
using ShopKeeper.Application.Sales.Commands;
using ShopKeeper.Application.Sales.Queries;
using ShopKeeper.Infrastructure.Identity;

/// <summary>Reproduces a real incident: a live Offline Edition install's Sales History page threw
/// on every single load, 500ing with no test ever having caught it - GetSalesQuery had never been
/// exercised against SQLite at all before this file existed. Root cause: OrderByDescending and the
/// From/To range filters ran server-side against a DateTimeOffset column, which the SQLite
/// provider can't translate a relational comparison or ORDER BY on at all (same constraint
/// GetDashboardSummaryQuery's and ScheduledReportRunner's own doc comments document) - every
/// backend test in this repo runs against real SQLite (see CLAUDE.md), so this is exactly the
/// kind of bug that testing philosophy exists to catch, and would have, had this query ever been
/// covered at all.</summary>
public class GetSalesQueryTests : IDisposable
{
    private readonly SqliteTestDatabase _db = new();
    private readonly BcryptPasswordHasher _hasher = new();
    private readonly JwtTokenService _jwt = new(Options.Create(PosTestFixture.JwtTestSettings));

    private async Task<(PosTestFixture.SeededBusiness Seeded, ShopKeeper.Infrastructure.Persistence.AppDbContext Context, TestCurrentUserService Owner)> SeedWithSalesAsync(int saleCount)
    {
        var seeded = await PosTestFixture.SeedAsync(_db, _hasher, _jwt);
        var owner = seeded.AsOwner();
        var context = _db.CreateContext(owner);

        var product = await new CreateProductCommandHandler(context, owner, new PlanLimitService(context)).Handle(
            new CreateProductCommand("Widget", "SKU-QUERY", null, null, null, null, 10m, 6m, 10, true, 1000, seeded.BranchId),
            CancellationToken.None);

        var dispatcher = new NotificationDispatcher(context);
        for (var i = 0; i < saleCount; i++)
        {
            await new CreateSaleCommandHandler(context, owner, dispatcher).Handle(
                new CreateSaleCommand(
                    seeded.BranchId,
                    [new SaleLineInput(product.Id, 1, 0)],
                    0,
                    [new SalePaymentInput(ShopKeeper.Domain.Enums.PaymentMethod.Cash, 10m, null)]),
                CancellationToken.None);
        }

        return (seeded, context, owner);
    }

    [Fact]
    public async Task Handle_PaginatesWithoutThrowing_AgainstRealSqlite()
    {
        var (_, context, owner) = await SeedWithSalesAsync(3);

        var result = await new GetSalesQueryHandler(context, owner).Handle(
            new GetSalesQuery(null, null, null, null, Page: 1, PageSize: 2), CancellationToken.None);

        Assert.Equal(3, result.TotalCount);
        Assert.Equal(2, result.Items.Count);
    }

    [Fact]
    public async Task Handle_OrdersMostRecentFirst()
    {
        var (_, context, owner) = await SeedWithSalesAsync(3);

        var result = await new GetSalesQueryHandler(context, owner).Handle(
            new GetSalesQuery(null, null, null, null, Page: 1, PageSize: 10), CancellationToken.None);

        var createdAtDescending = result.Items.Select(i => i.CreatedAt).ToList();
        Assert.Equal(createdAtDescending.OrderByDescending(c => c).ToList(), createdAtDescending);
    }

    [Fact]
    public async Task Handle_FiltersByDateRange_WithoutThrowing()
    {
        var (_, context, owner) = await SeedWithSalesAsync(2);

        var result = await new GetSalesQueryHandler(context, owner).Handle(
            new GetSalesQuery(null, DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1), null, Page: 1, PageSize: 10),
            CancellationToken.None);

        Assert.Equal(2, result.TotalCount);

        var excluded = await new GetSalesQueryHandler(context, owner).Handle(
            new GetSalesQuery(null, DateTimeOffset.UtcNow.AddDays(1), null, null, Page: 1, PageSize: 10), CancellationToken.None);

        Assert.Equal(0, excluded.TotalCount);
    }

    public void Dispose() => _db.Dispose();
}
