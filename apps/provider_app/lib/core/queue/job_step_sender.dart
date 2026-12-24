import '../api/api_client.dart';
import '../api/generated/dynasty_api.g.dart';
import 'offline_queue.dart';

/// Sends one waiting action with the generated client.
Future<void> sendJobStep(ApiClient client, QueuedAction action) async {
  final api = DynastyApi(
    (request) => client.send(request.withHeader('idempotency-key', action.id)),
  );
  final call = switch (action.step) {
    JobStep.arrive => api.postProviderJobsByIdArrive,
    JobStep.pickup => api.postProviderJobsByIdPickup,
    JobStep.start => api.postProviderJobsByIdStart,
    JobStep.complete => api.postProviderJobsByIdComplete,
  };
  await call(action.jobId, body: action.body);
}
