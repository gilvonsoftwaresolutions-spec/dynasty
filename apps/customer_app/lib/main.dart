import 'package:material_ui/material_ui.dart';
import 'package:customer_app/app/app.dart';
import 'package:customer_app/core/app_services.dart';
import 'package:customer_app/core/config/app_config.dart';
import 'package:customer_app/core/session/secure_token_store.dart';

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
