import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../api/api_exception.dart';
import 'queue_store.dart';

/// The job steps that may wait for a connection. Accepting an offer may not:
/// it is only good for a short time.
enum JobStep { arrive, pickup, start, complete }

class QueuedAction {
  const QueuedAction({
    required this.id,
    required this.step,
    required this.jobId,
    required this.createdAt,
    this.body,
    this.refusal,
  });

  factory QueuedAction.fromJson(Object? json) {
    if (json
        case {
          'id': final String id,
          'step': final String step,
          'jobId': final String jobId,
          'createdAt': final String createdAt,
        }) {
      final map = json as Map;
      return QueuedAction(
        id: id,
        step: JobStep.values.byName(step),
        jobId: jobId,
        createdAt: DateTime.parse(createdAt),
        body: map['body'],
        refusal: map['refusal'] as String?,
      );
    }
    throw const FormatException('Unexpected queued action');
  }

  /// Also the Idempotency-Key, so sending again cannot act twice.
  final String id;
  final JobStep step;
  final String jobId;
  final DateTime createdAt;
  final Object? body;

  /// Set when the server refused it. It is then not sent again.
  final String? refusal;

  QueuedAction refused(String reason) => QueuedAction(
    id: id,
    step: step,
    jobId: jobId,
    createdAt: createdAt,
    body: body,
    refusal: reason,
  );

  Map<String, Object?> toJson() => {
    'id': id,
    'step': step.name,
    'jobId': jobId,
    'createdAt': createdAt.toIso8601String(),
    'body': body,
    'refusal': refusal,
  };
}

/// Keeps actions on the phone and sends them in order. The server decides
/// whether each one is allowed.
class OfflineQueue extends ChangeNotifier {
  OfflineQueue({required this.store, required this.send});

  final QueueStore store;
  final Future<void> Function(QueuedAction action) send;

  var _actions = <QueuedAction>[];
  Future<void>? _loading;
  Future<void>? _flushing;
  Future<void> _lastWrite = Future.value();

  List<QueuedAction> get waiting => [
    for (final a in _actions)
      if (a.refusal == null) a,
  ];

  List<QueuedAction> get refused => [
    for (final a in _actions)
      if (a.refusal != null) a,
  ];

  Future<void> load() => _loading ??= _load();

  Future<void> _load() async {
    try {
      final text = await store.read();
      if (text == null) return;
      try {
        _actions = [
          for (final item in jsonDecode(text) as List)
            QueuedAction.fromJson(item),
        ];
      } catch (_) {
        await store.setAside();
      }
      notifyListeners();
    } catch (_) {
      // Could not read: try again next time, and never write over it.
      _loading = null;
      rethrow;
    }
  }

  /// Returns only after the action is saved. Throws when it cannot be.
  Future<QueuedAction> add(JobStep step, String jobId, {Object? body}) async {
    await load();
    final random = Random.secure();
    final action = QueuedAction(
      id: List.generate(
        16,
        (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join(),
      step: step,
      jobId: jobId,
      createdAt: DateTime.now().toUtc(),
      body: body,
    );
    _actions = [..._actions, action];
    try {
      await _save();
    } catch (_) {
      _actions = [..._actions]..removeWhere((a) => a.id == action.id);
      rethrow;
    }
    return action;
  }

  /// Sends what is waiting. Calls made while it runs share the same run.
  Future<void> flush() =>
      _flushing ??= _flush().whenComplete(() => _flushing = null);

  Future<void> _flush() async {
    await load();
    while (waiting.isNotEmpty) {
      final action = waiting.first;
      try {
        await send(action);
        await discard(action.id);
      } on ServerException catch (error) {
        final status = error.status;
        // Busy, broken or signed out: keep it and try later.
        if (status < 400 || status >= 500 || const [401, 408, 429].contains(status)) {
          return;
        }
        final reason = error.message ?? 'Refused ($status)';
        _actions = [
          for (final a in _actions) a.id == action.id ? a.refused(reason) : a,
        ];
        await _save();
      } on ApiException {
        return;
      }
    }
  }

  Future<void> discard(String id) async {
    await load();
    _actions = [..._actions]..removeWhere((a) => a.id == id);
    await _save();
  }

  Future<void> clear() async {
    await load();
    _actions = [];
    await _save();
  }

  // One write at a time, each with the newest list.
  Future<void> _save() {
    final write = _lastWrite.then(
      (_) => store.write(jsonEncode([for (final a in _actions) a.toJson()])),
    );
    _lastWrite = write.catchError((Object _) {});
    notifyListeners();
    return write;
  }
}
