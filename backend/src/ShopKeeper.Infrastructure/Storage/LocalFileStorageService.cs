namespace ShopKeeper.Infrastructure.Storage;

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using ShopKeeper.Application.Common.Interfaces;

/// <summary>
/// Writes uploads under {ContentRoot}/App_Data/uploads/{folder}/ by default, served back out
/// at the "/uploads" request path (mapped in ShopKeeper.Api/Program.cs). Kept outside wwwroot
/// deliberately - this is a Web API project with no wwwroot by default, and App_Data reads
/// clearly as "persisted app data", not "static site assets".
///
/// Uploads:RootPath overrides the root entirely - the Offline Edition sidecar sets this to
/// its own %LOCALAPPDATA% uploads directory (see ShopKeeper.Api.Local/Program.cs), which is
/// NOT the same as this process's ContentRootPath (wherever Tauri's externalBin happens to
/// run the sidecar exe from). Without this override, uploads silently wrote to one directory
/// while the static-file server read from another - every uploaded product image or profile
/// photo 404'd and fell back to its placeholder icon, a real bug found via tester feedback,
/// not something caught by any test (nothing exercised both halves - write and serve - in the
/// same process before now).
/// </summary>
public class LocalFileStorageService(IHostEnvironment env, IConfiguration configuration) : IFileStorageService
{
    private const string DefaultUploadsRootFolderName = "App_Data/uploads";

    public async Task<string> SaveAsync(Stream content, string fileName, string folder, CancellationToken ct = default)
    {
        var uploadsRoot = configuration["Uploads:RootPath"]
            ?? Path.Combine(env.ContentRootPath, DefaultUploadsRootFolderName);
        var folderPath = Path.Combine(uploadsRoot, folder);
        Directory.CreateDirectory(folderPath);

        var fullPath = Path.Combine(folderPath, fileName);

        await using var fileStream = new FileStream(fullPath, FileMode.Create, FileAccess.Write, FileShare.None);
        await content.CopyToAsync(fileStream, ct);

        return $"/uploads/{folder}/{fileName}";
    }
}
