namespace ShopKeeper.Api.Tests.Storage;

using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using ShopKeeper.Infrastructure.Storage;

/// <summary>
/// Regression tests for a real bug found via tester feedback on the Offline Edition: every
/// uploaded product image and profile photo rendered as a placeholder, because uploads were
/// written under ContentRootPath/App_Data/uploads while the Offline Edition's static-file
/// server (see ShopKeeper.Api.Local/Program.cs) served "/uploads" from a different directory
/// (%LOCALAPPDATA%/MyShopkeeper/uploads) entirely - the file existed, just not where anything
/// ever looked for it.
/// </summary>
public class LocalFileStorageServiceTests : IDisposable
{
    private readonly string _tempContentRoot = Path.Combine(Path.GetTempPath(), "shopkeeper-test-" + Guid.NewGuid());
    private readonly string _tempOverrideRoot = Path.Combine(Path.GetTempPath(), "shopkeeper-test-" + Guid.NewGuid());

    private static IConfiguration ConfigWith(string? uploadsRootPath) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(uploadsRootPath is null
                ? []
                : new Dictionary<string, string?> { ["Uploads:RootPath"] = uploadsRootPath })
            .Build();

    private class FakeHostEnvironment(string contentRootPath) : IHostEnvironment
    {
        public string ContentRootPath { get; set; } = contentRootPath;
        public string EnvironmentName { get; set; } = "Test";
        public string ApplicationName { get; set; } = "ShopKeeper.Api.Tests";
        public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } =
            new Microsoft.Extensions.FileProviders.NullFileProvider();
    }

    [Fact]
    public async Task SaveAsync_WithNoOverrideConfigured_WritesUnderContentRootAppData()
    {
        var service = new LocalFileStorageService(new FakeHostEnvironment(_tempContentRoot), ConfigWith(null));

        var url = await service.SaveAsync(new MemoryStream([1, 2, 3]), "photo.png", "products", CancellationToken.None);

        Assert.Equal("/uploads/products/photo.png", url);
        var expectedPath = Path.Combine(_tempContentRoot, "App_Data", "uploads", "products", "photo.png");
        Assert.True(File.Exists(expectedPath));
    }

    [Fact]
    public async Task SaveAsync_WithUploadsRootPathConfigured_WritesThereInstead()
    {
        // This is exactly what ShopKeeper.Api.Local/Program.cs sets - the Offline Edition's
        // %LOCALAPPDATA% uploads directory, not ContentRootPath (wherever Tauri's externalBin
        // happens to run the sidecar exe from - never the same directory).
        var service = new LocalFileStorageService(new FakeHostEnvironment(_tempContentRoot), ConfigWith(_tempOverrideRoot));

        var url = await service.SaveAsync(new MemoryStream([1, 2, 3]), "logo.png", "business-logos", CancellationToken.None);

        Assert.Equal("/uploads/business-logos/logo.png", url);
        var expectedPath = Path.Combine(_tempOverrideRoot, "business-logos", "logo.png");
        Assert.True(File.Exists(expectedPath));

        // The whole point of the override: nothing should land under ContentRootPath at all.
        Assert.False(Directory.Exists(Path.Combine(_tempContentRoot, "App_Data")));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempContentRoot)) Directory.Delete(_tempContentRoot, recursive: true);
        if (Directory.Exists(_tempOverrideRoot)) Directory.Delete(_tempOverrideRoot, recursive: true);
    }
}
