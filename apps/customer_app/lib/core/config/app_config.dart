/// Set with --dart-define-from-file=config/<environment>.json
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
}
