import 'package:path_provider/path_provider.dart';

import 'api/api_client.dart';
import 'api/generated/dynasty_api.g.dart';
import 'api/http_transport.dart';
import 'location/geolocator_source.dart';
import 'location/location_tracker.dart';
import 'queue/job_step_sender.dart';
import 'queue/offline_queue.dart';
import 'queue/queue_store.dart';
import 'session/session_controller.dart';
import 'session/session_manager.dart';
import 'session/token_store.dart';

/// The objects the whole app shares.
class AppServices {
  factory AppServices({
    required Uri? baseUri,
    required TokenStore store,
    HttpTransport? transport,
    QueueStore? queueStore,
    LocationSource? locationSource,
  }) {
    final http = transport ?? IoHttpTransport();
    final publicClient = ApiClient(baseUri: baseUri, transport: http);
    final publicApi = DynastyApi(publicClient.send);
    final session = SessionManager(store: store, api: publicApi);
    final client = ApiClient(
      baseUri: baseUri,
      transport: http,
      tokens: session,
    );
    final api = DynastyApi(client.send);
    final controller = SessionController(
      session: session,
      api: api,
      hasApiAddress: baseUri != null,
    );
    final queue = OfflineQueue(
      store: queueStore ?? FileQueueStore(getApplicationSupportDirectory),
      send: (action) => sendJobStep(client, action),
    );
    controller.onSignOut = queue.clear;
    return AppServices._(
      api,
      publicApi,
      publicClient,
      controller,
      queue,
      LocationTracker(locationSource ?? const GeolocatorSource()),
    );
  }

  AppServices._(
    this.api,
    this.publicApi,
    this._publicClient,
    this.controller,
    this.queue,
    this.location,
  );

  final ApiClient _publicClient;

  /// Sends the signed-in user's token and renews it when it expires.
  final DynastyApi api;

  /// For sign-in and other addresses used before there is a session.
  final DynastyApi publicApi;
  final SessionController controller;
  final OfflineQueue queue;
  final LocationTracker location;

  SessionManager get session => controller.session;

  /// [publicApi] for an address that must not act twice: the server answers a
  /// repeat with the same [key] as it answered the first time.
  DynastyApi idempotentApi(String key) => DynastyApi(
    (request) => _publicClient.send(request.withHeader('idempotency-key', key)),
  );

  /// Sends waiting actions, but only for a signed-in rider or driver.
  Future<void> sync() async {
    if (controller.state is SessionReady) await queue.flush();
  }
}
