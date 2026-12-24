import 'dart:async';
import 'dart:collection';

import 'package:flutter/foundation.dart';

class LocationPoint {
  const LocationPoint({
    required this.latitude,
    required this.longitude,
    required this.accuracy,
    required this.recordedAt,
  });

  final double latitude;
  final double longitude;

  /// In metres.
  final double accuracy;
  final DateTime recordedAt;
}

enum LocationAccess { granted, denied, blocked, serviceOff }

abstract interface class LocationSource {
  /// Asks the user when needed.
  Future<LocationAccess> request();

  /// Keeps giving points while the app is in the background.
  Stream<LocationPoint> points();
}

enum TrackingStatus { off, starting, on, denied, blocked, serviceOff, failed }

/// Collects points on the phone. Sending them waits for the agreed format
/// (task 132). Nothing is saved to disk.
class LocationTracker extends ChangeNotifier {
  LocationTracker(this.source);

  /// The oldest point is dropped beyond this, to protect memory.
  static const capacity = 500;

  final LocationSource source;
  final _points = Queue<LocationPoint>();
  StreamSubscription<LocationPoint>? _subscription;
  int _generation = 0;
  TrackingStatus _status = TrackingStatus.off;

  TrackingStatus get status => _status;
  List<LocationPoint> get points => List.unmodifiable(_points);

  Future<void> start() async {
    if (_status == TrackingStatus.on || _status == TrackingStatus.starting) {
      return;
    }
    final generation = ++_generation;
    _set(TrackingStatus.starting);
    try {
      final access = await source.request();
      // Stopped while the user was answering.
      if (generation != _generation) return;
      if (access != LocationAccess.granted) {
        _set(TrackingStatus.values.byName(access.name));
        return;
      }
      _subscription = source.points().listen(
        (point) {
          _points.add(point);
          if (_points.length > capacity) _points.removeFirst();
          notifyListeners();
        },
        onError: (Object _) => _fail(),
        onDone: _fail,
      );
      _set(TrackingStatus.on);
    } catch (_) {
      if (generation == _generation) _set(TrackingStatus.failed);
    }
  }

  void _fail() {
    _generation++;
    unawaited(_subscription?.cancel());
    _subscription = null;
    _set(TrackingStatus.failed);
  }

  Future<void> stop() async {
    _generation++;
    final subscription = _subscription;
    _subscription = null;
    _points.clear();
    if (_status != TrackingStatus.off) _set(TrackingStatus.off);
    await subscription?.cancel();
  }

  void _set(TrackingStatus status) {
    _status = status;
    notifyListeners();
  }
}
