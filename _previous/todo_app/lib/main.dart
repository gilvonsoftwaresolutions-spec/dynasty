import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'todo.dart';

void main() => runApp(const MyApp());

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  ThemeData _theme(Brightness brightness) => ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF2F5D8C),
          brightness: brightness,
        ),
      );

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'Todo',
        debugShowCheckedModeBanner: false,
        theme: _theme(Brightness.light),
        darkTheme: _theme(Brightness.dark),
        home: const TodoPage(),
      );
}

enum Filter { all, active, done }

class TodoPage extends StatefulWidget {
  const TodoPage({super.key});

  @override
  State<TodoPage> createState() => _TodoPageState();
}

class _TodoPageState extends State<TodoPage> {
  static const _key = 'todos';

  final _input = TextEditingController();
  List<Todo> _todos = [];
  Filter _filter = Filter.all;
  bool _loading = true;
  bool _canSave = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      if (raw != null) {
        _todos = (jsonDecode(raw) as List)
            .map((e) => Todo.fromJson(e as Map<String, dynamic>))
            .toList();
      }
    } catch (_) {
      // Do not overwrite data that could not be read.
      _canSave = false;
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _save() async {
    if (!_canSave) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(
        _key, jsonEncode(_todos.map((t) => t.toJson()).toList()));
  }

  void _change(VoidCallback action) {
    setState(action);
    _save();
  }

  void _add() {
    final title = _input.text.trim();
    if (title.isEmpty) return;
    final id = DateTime.now().microsecondsSinceEpoch.toString();
    _change(() => _todos.insert(0, Todo(id: id, title: title)));
    _input.clear();
  }

  void _delete(Todo todo) {
    final index = _todos.indexOf(todo);
    _change(() => _todos.remove(todo));
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(
        content: const Text('Task deleted'),
        showCloseIcon: true,
        action: SnackBarAction(
          label: 'Undo',
          onPressed: () => _change(
              () => _todos.insert(index.clamp(0, _todos.length), todo)),
        ),
      ));
  }

  Future<void> _edit(Todo todo) async {
    var text = todo.title;
    final result = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Edit task'),
        content: TextFormField(
          initialValue: text,
          autofocus: true,
          onChanged: (v) => text = v,
          onFieldSubmitted: (v) => Navigator.pop(context, v),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.pop(context, text),
              child: const Text('Save')),
        ],
      ),
    );
    final title = result?.trim() ?? '';
    if (title.isNotEmpty && mounted) _change(() => todo.title = title);
  }

  @override
  Widget build(BuildContext context) {
    final visible = _todos
        .where((t) => switch (_filter) {
              Filter.all => true,
              Filter.active => !t.done,
              Filter.done => t.done,
            })
        .toList();
    final left = _todos.where((t) => !t.done).length;

    return Scaffold(
      appBar: AppBar(
        title: Text(_loading ? 'Todo' : 'Todo ($left left)'),
        actions: [
          IconButton(
            tooltip: 'Clear completed',
            icon: const Icon(Icons.delete_sweep_outlined),
            onPressed: _todos.any((t) => t.done)
                ? () => _change(() => _todos.removeWhere((t) => t.done))
                : null,
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : SafeArea(
              child: Column(
                children: [
                  if (!_canSave)
                    const Text('Could not load tasks. Changes will not be saved.'),
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: TextField(
                      controller: _input,
                      textInputAction: TextInputAction.done,
                      onSubmitted: (_) => _add(),
                      decoration: InputDecoration(
                        hintText: 'Add a task',
                        border: const OutlineInputBorder(),
                        suffixIcon: IconButton(
                          tooltip: 'Add task',
                          icon: const Icon(Icons.add),
                          onPressed: _add,
                        ),
                      ),
                    ),
                  ),
                  SegmentedButton<Filter>(
                    segments: const [
                      ButtonSegment(value: Filter.all, label: Text('All')),
                      ButtonSegment(value: Filter.active, label: Text('Active')),
                      ButtonSegment(value: Filter.done, label: Text('Done')),
                    ],
                    selected: {_filter},
                    onSelectionChanged: (s) =>
                        setState(() => _filter = s.first),
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: visible.isEmpty
                        ? const Center(child: Text('No tasks here'))
                        : ListView.builder(
                            itemCount: visible.length,
                            itemBuilder: (context, i) => _tile(visible[i]),
                          ),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _tile(Todo todo) => Dismissible(
        key: ValueKey(todo.id),
        direction: DismissDirection.endToStart,
        onDismissed: (_) => _delete(todo),
        background: Container(
          color: Theme.of(context).colorScheme.errorContainer,
          alignment: Alignment.centerRight,
          padding: const EdgeInsets.only(right: 24),
          child: const Icon(Icons.delete_outline),
        ),
        child: ListTile(
          leading: Checkbox(
            value: todo.done,
            onChanged: (v) => _change(() => todo.done = v ?? false),
          ),
          title: Text(
            todo.title,
            style: todo.done
                ? const TextStyle(decoration: TextDecoration.lineThrough)
                : null,
          ),
          onTap: () => _edit(todo),
          trailing: IconButton(
            tooltip: 'Delete task',
            icon: const Icon(Icons.close),
            onPressed: () => _delete(todo),
          ),
        ),
      );
}
