import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pilot/narrow.dart' as narrow;
import 'package:pilot/offers.dart' as offers;
import 'package:pilot/wide.dart' as wide;

void main() {
  for (final (widget, width, columns) in [
    (const narrow.SelectedLayer(), 88.0, 1),
    (const offers.SelectedLayer(), 175.0, 2),
    (const wide.SelectedLayer(), 280.0, 3),
  ]) {
    testWidgets('At $width show $columns offers per row', (tester) async {
      await tester.pumpWidget(Directionality(
        textDirection: TextDirection.ltr,
        child: Center(child: widget),
      ));
      expect(tester.getSize(find.byWidget(widget)), Size(width, 100));
      final origin = tester.getTopLeft(find.text('New'));
      for (final (i, label) in ['New', 'Hot', 'Top'].indexed) {
        final offset = tester.getTopLeft(find.text(label)) - origin;
        expect(offset, Offset(88.0 * (i % columns), 36.0 * (i ~/ columns)));
      }
    });
  }
}
