namespace ShopKeeper.Application.Sales.Queries;

using MediatR;
using Microsoft.EntityFrameworkCore;
using ShopKeeper.Application.Common.Dtos;
using ShopKeeper.Application.Common.Extensions;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Application.Sales.Dtos;
using ShopKeeper.Domain.Constants;

public record GetSalesQuery(
    Guid? BranchId,
    DateTimeOffset? From,
    DateTimeOffset? To,
    string? Status,
    int Page,
    int PageSize,
    Guid? CustomerId = null) : IRequest<PagedResult<SaleListItemDto>>;

public class GetSalesQueryHandler(IAppDbContext db, ICurrentUserService currentUser)
    : IRequestHandler<GetSalesQuery, PagedResult<SaleListItemDto>>
{
    public async Task<PagedResult<SaleListItemDto>> Handle(GetSalesQuery request, CancellationToken cancellationToken)
    {
        currentUser.RequirePermission(PermissionKeys.SalesView);
        if (request.BranchId.HasValue)
        {
            currentUser.RequireBranchAccess(request.BranchId.Value);
        }
        var effectiveBranchId = request.BranchId ?? currentUser.BranchId;

        var query =
            from sale in db.Sales
            join branch in db.Branches on sale.BranchId equals branch.Id
            join cashier in db.Users on sale.CashierUserId equals cashier.Id
            select new { sale, branch.Name, cashier.FirstName, cashier.LastName, ItemCount = sale.Items.Count };

        if (effectiveBranchId.HasValue)
        {
            query = query.Where(x => x.sale.BranchId == effectiveBranchId);
        }

        if (!string.IsNullOrWhiteSpace(request.Status) && Enum.TryParse<Domain.Enums.SaleStatus>(request.Status, out var status))
        {
            query = query.Where(x => x.sale.Status == status);
        }

        if (request.CustomerId.HasValue)
        {
            query = query.Where(x => x.sale.CustomerId == request.CustomerId);
        }

        // From/To filtering, ordering, and pagination all happen client-side below, after a
        // single materializing round trip: the SQLite provider this edition actually runs on
        // can't translate a relational comparison or an ORDER BY on a DateTimeOffset column at
        // all (same constraint GetDashboardSummaryQuery's and ScheduledReportRunner's own doc
        // comments document) - this threw InvalidOperationException on every real call against
        // SQLite, caught live on a real Offline Edition install opening Sales History for the
        // first time, not by any test (nothing previously exercised GetSalesQuery against
        // SQLite at all). Matches GetDashboardSummaryQuery's own precedent for this exact
        // limitation; revisit if a single business's sale volume ever makes this the bottleneck.
        var materialized = await query.ToListAsync(cancellationToken);

        IEnumerable<(Domain.Entities.Sale sale, string Name, string FirstName, string LastName, int ItemCount)> filtered =
            materialized.Select(x => (x.sale, x.Name, x.FirstName, x.LastName, x.ItemCount));

        if (request.From.HasValue)
        {
            filtered = filtered.Where(x => x.sale.CreatedAt >= request.From);
        }

        if (request.To.HasValue)
        {
            filtered = filtered.Where(x => x.sale.CreatedAt <= request.To);
        }

        var ordered = filtered.OrderByDescending(x => x.sale.CreatedAt).ToList();
        var totalCount = ordered.Count;

        var page = Math.Max(request.Page, 1);
        var pageSize = Math.Clamp(request.PageSize, 1, 200);

        var rows = ordered.Skip((page - 1) * pageSize).Take(pageSize).ToList();

        var items = rows.Select(x => new SaleListItemDto(
            x.sale.Id, x.sale.SaleNumber, x.Name, $"{x.FirstName} {x.LastName}", x.sale.Total, x.sale.GrossProfit,
            x.sale.Status.ToString(), x.ItemCount, x.sale.CreatedAt)).ToList();

        return new PagedResult<SaleListItemDto>(items, totalCount, page, pageSize);
    }
}
