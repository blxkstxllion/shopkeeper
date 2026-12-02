namespace ShopKeeper.Application.Common.Services;

using Microsoft.EntityFrameworkCore;
using ShopKeeper.Application.Common.Exceptions;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Domain.Constants;
using ShopKeeper.Domain.Enums;

/// <summary>
/// Enforces the branch/product/staff caps in PlanLimits at the three kinds of places new
/// resources actually get created. Downgrading a plan never deletes or deactivates anything
/// already over the new limit - these checks only ever block *new* creation, so a plan change
/// has no destructive side effect on existing data.
///
/// Every count query here uses IgnoreQueryFilters() with an explicit BusinessId predicate - not
/// because the normal tenant filter is wrong, but because businessId is always an explicitly
/// validated parameter, not necessarily the caller's own ambient tenant context. Two of the three
/// call sites (AcceptInvitationCommand, AcceptInvitationForExistingUserCommand) accept an
/// invitation into a business that isn't - or, for the unauthenticated case, can't be - the
/// caller's active tenant, exactly like those handlers' own existing IgnoreQueryFilters() lookups
/// on PendingInvitation/Roles. Relying on the implicit filter here would silently under-count (or
/// zero out) staff in precisely that case.
/// </summary>
// IEditionInfo is optional (defaults to null, i.e. "not the offline edition") purely so the
// ~20 existing tests that construct this directly as `new PlanLimitService(context)` keep
// compiling unchanged - real DI always supplies a registered IEditionInfo regardless of the
// parameter being optional (DefaultEditionInfo or OfflineEditionInfo, see
// Infrastructure/DependencyInjection.cs and ShopKeeper.Api.Local/Program.cs), so production
// behavior is unaffected; only tests that construct this directly and don't care about the
// offline-branch-limit get the ordinary (non-offline) behavior by default.
public class PlanLimitService(IAppDbContext db, IEditionInfo? editionInfo = null)
{
    public async Task EnsureCanAddBranchAsync(Guid businessId, CancellationToken ct)
    {
        var count = await db.Branches.IgnoreQueryFilters().CountAsync(b => b.BusinessId == businessId, ct);

        // The Offline Edition is explicitly single-shop/single-branch - CompleteLocalSetupCommand
        // creates exactly one "Main" branch and never offers a way to add more. It's seeded at
        // PlanTier.EnterpriseAi (see that command's doc comment), which would otherwise allow many
        // branches - this caps it at 1 regardless of tier, since "add a branch" makes no sense for
        // a one-device, one-business install with no second location to actually run it from.
        if (editionInfo?.IsOfflineEdition == true)
        {
            if (count >= 1)
            {
                throw new ConflictException("The offline edition supports a single branch only.");
            }

            return;
        }

        var limits = await GetLimitsAsync(businessId, ct);
        if (count >= limits.MaxBranches)
        {
            throw new ConflictException("You've reached your plan's branch limit. Upgrade to add more.");
        }
    }

    public async Task EnsureCanAddProductAsync(Guid businessId, CancellationToken ct)
    {
        var business = await db.Businesses.FirstAsync(b => b.Id == businessId, ct);
        if (business.HasUnlimitedInventoryAddOn)
        {
            return;
        }

        var limits = PlanLimits.For(business.PlanTier);
        var count = await db.Products.IgnoreQueryFilters().CountAsync(p => p.BusinessId == businessId && p.IsActive, ct);
        if (count >= limits.MaxProducts)
        {
            throw new ConflictException("You've reached your plan's product limit. Upgrade to add more.");
        }
    }

    public async Task EnsureCanAddStaffAsync(Guid businessId, CancellationToken ct)
    {
        var limits = await GetLimitsAsync(businessId, ct);
        var count = await db.BusinessUsers.IgnoreQueryFilters()
            .CountAsync(bu => bu.BusinessId == businessId && bu.Status != BusinessUserStatus.Removed, ct);
        if (count >= limits.MaxStaff)
        {
            throw new ConflictException("You've reached your plan's staff limit. Upgrade to add more.");
        }
    }

    private async Task<PlanLimitInfo> GetLimitsAsync(Guid businessId, CancellationToken ct)
    {
        var tier = await db.Businesses.Where(b => b.Id == businessId).Select(b => b.PlanTier).FirstAsync(ct);
        return PlanLimits.For(tier);
    }
}
