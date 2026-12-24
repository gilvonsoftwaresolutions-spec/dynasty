// Talks to a real server. Skipped unless a server is named:
//
//   flutter test test/staging_smoke_test.dart \
//     --dart-define-from-file=config/staging.json --dart-define=SMOKE=true
//
// To also check an account, add --dart-define=SMOKE_ACCESS_TOKEN=... and
// --dart-define=SMOKE_REFRESH_TOKEN=... (an expired access token also checks
// renewing).
import 'package:provider_app/core/app_services.dart';
import 'package:provider_app/core/config/app_config.dart';
import 'package:provider_app/core/session/auth_shapes.dart';
import 'package:provider_app/core/session/session_controller.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fakes.dart';

void main() {
  const enabled = bool.fromEnvironment('SMOKE');
  const access = String.fromEnvironment('SMOKE_ACCESS_TOKEN');
  const refresh = String.fromEnvironment('SMOKE_REFRESH_TOKEN');

  AppServices app() {
    expect(
      AppConfig.apiUri,
      isNotNull,
      reason: 'No usable API address: ${AppConfig.apiUrl}',
    );
    return AppServices(baseUri: AppConfig.apiUri, store: MemoryTokenStore());
  }

  test('the server answers the health check', () async {
    final health = await app().publicApi.getHealth();
    expect(health.status, 'ok');
  }, skip: enabled ? false : 'Needs a server: --dart-define=SMOKE=true');

  test(
    'a rider or driver account opens the app',
    () async {
      final services = AppServices(
        baseUri: AppConfig.apiUri,
        store: MemoryTokenStore(
          const SessionTokens(accessToken: access, refreshToken: refresh),
        ),
      );
      await services.controller.start();
      expect(services.controller.state, isA<SessionReady>());
    },
    skip: enabled && access != '' && refresh != ''
        ? false
        : 'Needs a server and a rider or driver account\'s tokens',
  );
}
