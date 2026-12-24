import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/app_services.dart';
import '../../core/location/location_tracker.dart';

/// Shows what is still waiting to be sent. Going online is a later task.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.services});

  final AppServices services;

  @override
  Widget build(BuildContext context) {
    final queue = services.queue;
    final location = services.location;
    return ListenableBuilder(
      listenable: Listenable.merge([queue, location]),
      builder: (context, _) => ListView(
        children: [
          ListTile(
            leading: const Icon(Icons.sync),
            title: Text('Waiting to be sent: ${queue.waiting.length}'),
          ),
          for (final action in queue.refused)
            ListTile(
              leading: const Icon(Icons.error_outline),
              title: Text('Not accepted: ${action.step.name}'),
              subtitle: Text(action.refusal!),
              trailing: IconButton(
                icon: const Icon(Icons.close),
                tooltip: 'Dismiss',
                onPressed: () => queue.discard(action.id),
              ),
            ),
          // For testing on a real phone only. Not in release builds.
          if (kDebugMode)
            SwitchListTile(
              title: const Text('Location test'),
              subtitle: Text(
                '${location.status.name}, ${location.points.length} points',
              ),
              value: location.status == TrackingStatus.on,
              onChanged: (on) => on ? location.start() : location.stop(),
            ),
        ],
      ),
    );
  }
}
