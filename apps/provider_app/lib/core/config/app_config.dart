/// Set with `--dart-define-from-file=config/<environment>.json`
class AppConfig {
  static const environment = String.fromEnvironment(
    'APP_ENV',
    defaultValue: 'development',
  );

  /// 10.0.2.2 is how an Android emulator reaches your computer.
  static const apiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'http://10.0.2.2:4000/api/v1',
  );

  static Uri? get apiUri => parseApiUrl(apiUrl, environment);

  /// Null when [url] cannot be used: empty, still the `.invalid` placeholder,
  /// or without HTTPS outside development.
  static Uri? parseApiUrl(String url, String environment) {
    final uri = Uri.tryParse(url.trim());
    if (uri == null || uri.host.isEmpty || uri.host.endsWith('.invalid')) {
      return null;
    }
    if (uri.scheme == 'https') return uri;
    return uri.scheme == 'http' && environment == 'development' ? uri : null;
  }
}
