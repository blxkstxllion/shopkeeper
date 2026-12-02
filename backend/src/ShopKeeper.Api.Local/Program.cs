using System.Security.Cryptography;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using ShopKeeper.Api.Local;
using ShopKeeper.Api.Middleware;
using ShopKeeper.Application;
using ShopKeeper.Application.Common.Interfaces;
using ShopKeeper.Infrastructure;
using ShopKeeper.Infrastructure.Persistence;

// Required one-time global setting for QuestPDF (report export PDF rendering), same as
// ShopKeeper.Api/Program.cs - Community license is free under $1M USD annual gross revenue.
QuestPDF.Settings.License = QuestPDF.Infrastructure.LicenseType.Community;

// Generated fresh every process launch and printed to stdout immediately, before anything else
// runs - Tauri's Rust shell (frontend/src-tauri/src/lib.rs) is already piping this process's
// stdout and watches for this line, caching the token in app-managed state so the frontend can
// retrieve it via a Tauri command and attach it as a header on every request. See
// LocalApiTokenMiddleware's doc comment for why this is the real authorization boundary, not
// LocalAuthenticationHandler or the 127.0.0.1 binding.
var localApiToken = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
Console.WriteLine($"LOCAL_API_TOKEN={localApiToken}");

var builder = WebApplication.CreateBuilder(args);

// Every setting below is set directly in code rather than read from appsettings.json, even
// though every other ASP.NET Core project in this repo uses one - deliberately. This runs as a
// Tauri externalBin sidecar (see Phase 2 of the plan): Tauri's build only copies the one exe
// file a sidecar is declared as, not arbitrary sibling files sitting next to it in
// src-tauri/binaries/ - confirmed the hard way, appsettings.json silently wasn't present next to
// the running sidecar, so it fell through to the Postgres default. Rather than fighting Tauri's
// bundle.resources copying semantics for one small, fixed, never-user-configurable settings
// file, making the single published exe genuinely need nothing else beside it is simpler and
// removes an entire class of "forgot to ship a sibling file" bug for the Phase 4 installer too.
//
// %LOCALAPPDATA% is the correct per-user, always-writable location for a desktop app's own data
// on Windows, regardless of where the exe itself is installed (often Program Files, not
// writable by a standard user) - a path relative to the install directory would silently fail
// to create the DB file on a real installed copy, not just in this dev setup.
var appDataRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MyShopkeeper");
Directory.CreateDirectory(appDataRoot);
builder.Configuration["ConnectionStrings:Default"] = $"Data Source={Path.Combine(appDataRoot, "shopkeeper.db")}";
builder.Configuration["Database:Provider"] = "Sqlite";
builder.Configuration["Urls"] = "http://127.0.0.1:58732";
// Must be set before builder.Build() - LocalFileStorageService (a singleton, resolved lazily
// on first upload) reads this via IConfiguration, and without this override it falls back to
// ContentRootPath/App_Data/uploads, a different directory than the one UseStaticFiles below
// actually serves "/uploads" from. See LocalFileStorageService's doc comment for the bug this
// mismatch caused: uploads silently wrote to the wrong place, every image 404'd.
var uploadsPath = Path.Combine(appDataRoot, "uploads");
builder.Configuration["Uploads:RootPath"] = uploadsPath;
// Never validated in this edition (no AddJwtBearer scheme) - exists only because
// CompleteOnboardingCommand internally calls TokenIssuer.IssueAsync as a side effect, which
// would throw without a syntactically-valid (32+ byte) secret. See CompleteLocalSetupCommand's
// doc comment.
builder.Configuration["Jwt:Secret"] = "offline-edition-local-only-placeholder-secret-never-validated";
builder.Configuration["Jwt:Issuer"] = "ShopKeeperLocal";
builder.Configuration["Jwt:Audience"] = "ShopKeeperLocal";

builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter());
    });

builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);

builder.Services.AddSingleton<ILocalIdentityCache, LocalIdentityCache>();
builder.Services.AddSingleton<IEditionInfo>(new OfflineEditionInfo());

// Only registered here, not in AddInfrastructure like ScheduledReportRunner - daily restock/
// personal reminders are an offline-edition-only concept (see PersonalReminder's doc comment),
// so the SaaS process should never even instantiate this hosted service, not just never have
// anything for it to find.
builder.Services.AddHostedService<ShopKeeper.Infrastructure.BackgroundJobs.OfflineReminderRunner>();

// The only auth scheme in this edition - see LocalAuthenticationHandler's doc comment for why
// there's no JWT/login at all. No CORS restriction either: this process only ever binds to
// 127.0.0.1 as a Tauri sidecar (see Phase 2 of the plan) - nothing outside the local machine can
// ever reach it, so a permissive policy here carries none of the risk it would on the hosted API.
builder.Services.AddAuthentication(LocalAuthenticationHandler.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, LocalAuthenticationHandler>(LocalAuthenticationHandler.SchemeName, _ => { });
builder.Services.AddAuthorization();

const string LocalCorsPolicy = "LocalCorsPolicy";
builder.Services.AddCors(options =>
{
    options.AddPolicy(LocalCorsPolicy, policy => policy.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod());
});

// /health/live is what the frontend's splash screen polls while waiting for the sidecar to come
// up (see Phase 2) - no dependency checks, just "is the process accepting requests yet."
builder.Services.AddHealthChecks()
    .AddDbContextCheck<AppDbContext>("database", tags: ["ready"]);

var app = builder.Build();

// Same %LOCALAPPDATA% directory as the DB above, not ContentRootPath - product images need to
// survive and remain writable regardless of where the sidecar binary itself is installed.
Directory.CreateDirectory(uploadsPath);

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    await db.Database.MigrateAsync();
}

// Populate the identity cache from whatever's already in the DB before accepting any request -
// required for a restart of an already-set-up install (if this only ran after setup, every
// request on a second launch would be misauthenticated as "no identity" until setup ran again,
// which it never would since CompleteLocalSetupCommand refuses to run twice).
await app.Services.GetRequiredService<ILocalIdentityCache>().RefreshAsync();

app.UseMiddleware<ExceptionHandlingMiddleware>();

// Same reasoning as ShopKeeper.Api/Program.cs: viewing an uploaded product image needs no
// Authorization header, matching how a public object-storage URL would behave.
app.UseStaticFiles(new StaticFileOptions
{
    FileProvider = new PhysicalFileProvider(uploadsPath),
    RequestPath = "/uploads",
});

app.UseCors(LocalCorsPolicy);

// After UseCors (so CORS preflight OPTIONS requests are still answered - they carry no token
// and must not be rejected, the browser needs the preflight response to proceed at all) but
// before anything that would act on the request. See LocalApiTokenMiddleware's doc comment.
app.UseMiddleware<LocalApiTokenMiddleware>(localApiToken);

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = check => check.Tags.Contains("ready") });

app.Run();
