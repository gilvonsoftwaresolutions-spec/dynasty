import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:provider_app/core/api/http_transport.dart';
import 'package:provider_app/core/queue/offline_queue.dart';
import 'package:provider_app/core/queue/queue_store.dart';
import 'package:provider_app/core/session/session_controller.dart';

import 'support/fakes.dart';

void main() {
  late Directory directory;
  setUp(() => directory = Directory.systemTemp.createTempSync('queue'));
  tearDown(() => directory.deleteSync(recursive: true));

  FileQueueStore files() => FileQueueStore(() async => directory);

  test('waiting actions survive a restart, in order', () async {
    final before = OfflineQueue(store: files(), send: (_) async {});
    await before.add(JobStep.arrive, 'j1');
    await before.add(JobStep.pickup, 'j1', body: {'note': 'gate'});

    final sent = <QueuedAction>[];
    final after = OfflineQueue(store: files(), send: (a) async => sent.add(a));
    await after.flush();

    expect(sent.map((a) => a.step), [JobStep.arrive, JobStep.pickup]);
    expect(sent.last.body, {'note': 'gate'});
    expect(after.waiting, isEmpty);
  });

  test('an unreadable file is set aside, not deleted', () async {
    File('${directory.path}/offline_queue.json').writeAsStringSync('{broken');
    final queue = OfflineQueue(store: files(), send: (_) async {});
    await queue.load();

    expect(queue.waiting, isEmpty);
    expect(
      File('${directory.path}/offline_queue.json.unreadable').existsSync(),
      isTrue,
    );
  });

  test('offline keeps it; sending again uses the same key', () async {
    final server = FakeServer()..offline = true;
    final app = services(server, MemoryTokenStore(oldTokens));
    await app.session.restore();
    await app.queue.add(JobStep.arrive, 'j1');

    await app.queue.flush();
    expect(app.queue.waiting, hasLength(1));
    server.offline = false;
    await Future.wait([app.queue.flush(), app.queue.flush()]);

    expect(app.queue.waiting, isEmpty);
    expect(server.count('/provider/jobs/j1/arrive'), 2);
    expect(
      server.requests.map((r) => r.headers['idempotency-key']).toSet(),
      hasLength(1),
    );
  });

  test('a refusal is kept and shown; a server fault is retried', () async {
    final server = FakeServer();
    final app = services(server, MemoryTokenStore(oldTokens));
    await app.session.restore();
    await app.queue.add(JobStep.start, 'j1');

    server.forced = const HttpReply(503, '');
    await app.queue.flush();
    expect(app.queue.waiting, hasLength(1));

    server.forced = errorReply(403, 'NOT_ALLOWED', 'Not your job');
    await app.queue.flush();
    expect(app.queue.waiting, isEmpty);
    expect(app.queue.refused.single.refusal, 'Not your job');
  });

  test('nothing is sent unless a rider or driver is signed in', () async {
    final server = FakeServer()..roles = ['customer'];
    final app = services(server, MemoryTokenStore(oldTokens));
    await app.queue.add(JobStep.arrive, 'j1');
    await app.controller.start();
    await app.sync();

    expect(app.controller.state, isA<SessionNoAccess>());
    expect(server.count('/arrive'), 0);
  });

  test('signing out clears the queue; an expired sign-in keeps it', () async {
    final app = services(FakeServer(), MemoryTokenStore(oldTokens));
    await app.session.restore();
    await app.queue.add(JobStep.arrive, 'j1');

    await app.session.expire(oldTokens.accessToken);
    expect(app.queue.waiting, hasLength(1));
    await app.controller.signOut();
    expect(app.queue.waiting, isEmpty);
  });
}
