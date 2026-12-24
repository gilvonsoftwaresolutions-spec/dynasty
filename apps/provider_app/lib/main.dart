import 'package:material_ui/material_ui.dart';
import 'package:provider_app/app/app.dart';
import 'package:provider_app/core/app_services.dart';
import 'package:provider_app/core/config/app_config.dart';
import 'package:provider_app/core/session/secure_token_store.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(
    App(
      services: AppServices(
        baseUri: AppConfig.apiUri,
        store: const SecureTokenStore(),
      ),
    ),
  );
}
