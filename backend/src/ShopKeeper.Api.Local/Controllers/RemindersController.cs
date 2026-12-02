namespace ShopKeeper.Api.Local.Controllers;

using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using ShopKeeper.Application.LocalEdition.Commands;
using ShopKeeper.Application.LocalEdition.Dtos;
using ShopKeeper.Application.LocalEdition.Queries;

/// <summary>Offline-edition-only (see PersonalReminder's doc comment) - lives here rather than
/// ShopKeeper.Api/Controllers (which Api.Local reuses via assembly-part discovery, see this
/// project's .csproj) specifically so personal reminders stay unreachable from the SaaS build's
/// actual HTTP surface, not merely unused by its frontend. Unlike LocalController this does carry
/// [Authorize]: there's no unauthenticated-before-setup case to support here, every request already
/// resolves to the single local owner via LocalAuthenticationHandler.</summary>
[Authorize]
[ApiController]
[Route("api/local/reminders")]
public class RemindersController(ISender mediator) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<PersonalReminderDto>>> GetAll(CancellationToken ct) =>
        Ok(await mediator.Send(new GetPersonalRemindersQuery(), ct));

    [HttpPost]
    public async Task<ActionResult<PersonalReminderDto>> Create(CreatePersonalReminderCommand command, CancellationToken ct) =>
        Ok(await mediator.Send(command, ct));

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        await mediator.Send(new DeletePersonalReminderCommand(id), ct);
        return NoContent();
    }
}
