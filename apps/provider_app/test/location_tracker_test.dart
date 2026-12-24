import 'package:flutter_test/flutter_test.dart';
import 'package:provider_app/core/location/location_tracker.dart';

import 'support/fakes.dart';

LocationPoint point() => LocationPoint(
  latitude: -1.29,
  longitude: 36.82,
  accuracy: 5,
  recordedAt: DateTime.utc(2026),
);

void main() {
  test('collects points until stopped, then forgets them', () async {
    final source = FakeLocationSource();
    final tracker = LocationTracker(source);
    await tracker.start();
    source.controller.add(point());
    await pumpEventQueue();

    expect(tracker.points, hasLength(1));
    await tracker.stop();
    expect(tracker.points, isEmpty);
    expect(source.controller.hasListener, isFalse);
  });

  test('does not listen without permission', () async {
    final source = FakeLocationSource()..access = LocationAccess.blocked;
    final tracker = LocationTracker(source);
    await tracker.start();

    expect(tracker.status, TrackingStatus.blocked);
    expect(source.controller.hasListener, isFalse);
  });

  test('a stop while asking permission wins', () async {
    final source = FakeLocationSource();
    final tracker = LocationTracker(source);
    final starting = tracker.start();
    await tracker.stop();
    await starting;

    expect(tracker.status, TrackingStatus.off);
    expect(source.controller.hasListener, isFalse);
  });
}
