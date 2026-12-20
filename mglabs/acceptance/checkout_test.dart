import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:pilot/checkout.dart';
void main(){
 testWidgets('checkout shows the exact price and maintains the card size',(tester)async{
 await tester.pumpWidget(const Directionality(textDirection:TextDirection.ltr, child:Center(child:SelectedLayer())));
 expect(find.textContaining(r'$5'),findsOneWidget);
 expect(tester.getSize(find.byType(SelectedLayer)),const Size(320,60));
 });
}
