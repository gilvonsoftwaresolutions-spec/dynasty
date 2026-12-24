import 'api/api_client.dart';
import 'api/generated/dynasty_api.g.dart';
import 'api/http_transport.dart';
import 'session/session_controller.dart';
import 'session/session_manager.dart';
import 'session/token_store.dart';

/// The objects the whole app shares.
class AppServices {
  factory AppServices({
    required Uri? baseUri,
    required TokenStore store,
    HttpTransport? transport,
  }) {
    final http = transport ?? IoHttpTransport();
    final publicClient = ApiClient(baseUri: baseUri, transport: http);
    final publicApi = DynastyApi(publicClient.send);
    final session = SessionManager(store: store, api: publicApi);
    final api = DynastyApi(
      ApiClient(baseUri: baseUri, transport: http, tokens: session).send,
    );
    return AppServices._(
      api,
      publicApi,
      publicClient,
      SessionController(
        session: session,
        api: api,
        hasApiAddress: baseUri != null,
      ),
    );
  }

  AppServices._(
    this.api,
    this.publicApi,
    this._publicClient,
    this.controller,
  );

  final ApiClient _publicClient;

  /// Sends the signed-in user's token and renews it when it expires.
  final DynastyApi api;

  /// For sign-in and other addresses used before there is a session.
  final DynastyApi publicApi;
  final SessionController controller;

  SessionManager get session => controller.session;

  /// [publicApi] for an address that must not act twice: the server answers a
  /// repeat with the same [key] as it answered the first time.
  DynastyApi idempotentApi(String key) => DynastyApi(
    (request) =>
        _publicClient.send(request.withHeader('idempotency-key', key)),
  );
}
