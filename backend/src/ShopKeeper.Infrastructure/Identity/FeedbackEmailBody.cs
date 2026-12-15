namespace ShopKeeper.Infrastructure.Identity;

using System.Net;
using ShopKeeper.Domain.Enums;

/// <summary>Shared by SesEmailSender/ResendEmailSender - unlike EmailTemplates.Build (every
/// other email here), this has no call-to-action button, just the submitted report itself, so
/// it doesn't reuse that template. Message is free-text user input and must be HTML-encoded -
/// this is the one email body in the app built from content an anonymous, unauthenticated
/// caller (the Offline Edition has no account at all) supplied directly.</summary>
internal static class FeedbackEmailBody
{
    public static (string Html, string Text) Build(
        FeedbackType type, string message, string? contactEmail, string? businessContext, string source,
        string? appVersion)
    {
        var encodedMessage = WebUtility.HtmlEncode(message).Replace("\n", "<br>");
        var html = $"""
            <p><strong>Type:</strong> {type}</p>
            <p><strong>Source:</strong> {WebUtility.HtmlEncode(source)}</p>
            {(appVersion is null ? "" : $"<p><strong>App version:</strong> {WebUtility.HtmlEncode(appVersion)}</p>")}
            {(businessContext is null ? "" : $"<p><strong>From:</strong> {WebUtility.HtmlEncode(businessContext)}</p>")}
            {(contactEmail is null ? "" : $"<p><strong>Reply to:</strong> {WebUtility.HtmlEncode(contactEmail)}</p>")}
            <p>{encodedMessage}</p>
            """;
        var text = $"""
            Type: {type}
            Source: {source}
            {(appVersion is null ? "" : $"App version: {appVersion}\n")}{(businessContext is null ? "" : $"From: {businessContext}\n")}{(contactEmail is null ? "" : $"Reply to: {contactEmail}\n")}
            {message}
            """;
        return (html, text);
    }
}
