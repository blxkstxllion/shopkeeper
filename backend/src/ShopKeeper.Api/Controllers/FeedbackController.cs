namespace ShopKeeper.Api.Controllers;

using MediatR;
using Microsoft.AspNetCore.Cors;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using ShopKeeper.Application.Feedback.Commands;

/// <summary>No [Authorize]: the Offline Edition has no account/JWT at all, so submitting a bug
/// report or suggestion from it can't require one - see SubmitFeedbackCommand's doc comment.
/// Still enriched with business context automatically when a SaaS user's own JWT happens to be
/// attached, since ICurrentUserService just reads whatever claims are present either way.
/// [EnableCors("feedback")]/[EnableRateLimiting("feedback")]: both defined in Program.cs,
/// deliberately narrower than this app's default CORS/throttle policy - see there for why.</summary>
[ApiController]
[Route("api/feedback")]
[EnableCors("feedback")]
[EnableRateLimiting("feedback")]
public class FeedbackController(ISender mediator) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Submit(SubmitFeedbackCommand command, CancellationToken ct)
    {
        await mediator.Send(command, ct);
        return NoContent();
    }
}
