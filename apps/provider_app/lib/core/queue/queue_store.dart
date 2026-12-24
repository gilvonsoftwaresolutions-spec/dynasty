import 'dart:io';

/// Where the waiting actions are kept between app starts.
abstract interface class QueueStore {
  Future<String?> read();
  Future<void> write(String text);

  /// Moves unreadable content out of the way without deleting it.
  Future<void> setAside();
}

class FileQueueStore implements QueueStore {
  FileQueueStore(this.directory);

  final Future<Directory> Function() directory;

  Future<File> _file() async =>
      File('${(await directory()).path}/offline_queue.json');

  @override
  Future<String?> read() async {
    final file = await _file();
    return await file.exists() ? file.readAsString() : null;
  }

  @override
  Future<void> write(String text) async {
    final file = await _file();
    // Written beside and renamed, so a crash never leaves half a file.
    final next = File('${file.path}.tmp');
    await next.writeAsString(text, flush: true);
    await next.rename(file.path);
  }

  @override
  Future<void> setAside() async {
    final file = await _file();
    if (await file.exists()) await file.rename('${file.path}.unreadable');
  }
}
