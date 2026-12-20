
@MainActor func verifyOffers(_ width: Int, _ columns: Int) {
    let renderer = ImageRenderer(content: SelectedLayer())
    guard let image = renderer.cgImage else { fatalError("No offers") }
    precondition(image.width == width && image.height == 100)
    let bitmap = NSBitmapImageRep(cgImage: image)
    func pixel(_ x: Int, _ y: Int) -> NSColor {
        bitmap.colorAt(x:x, y:y)!.usingColorSpace(.sRGB)!
    }
    precondition(pixel(75, 18).redComponent > 0.95)
    precondition(pixel(75 + (1 % columns)*88, 18 + (1 / columns)*36).greenComponent > 0.95)
    precondition(pixel(75 + (2 % columns)*88, 18 + (2 / columns)*36).blueComponent > 0.95)
    precondition(pixel(84, 18).alphaComponent < 0.05)
    precondition(pixel(75, 30).alphaComponent < 0.05)
    print("SwiftUI verified", columns, "offers per row at", width, "points")
}
let expectations = ["narrow": (88, 1), "offers": (175, 2), "wide": (280, 3)]
let (expectedWidth, expectedColumns) = expectations[CommandLine.arguments[1]]!
verifyOffers(expectedWidth, expectedColumns)
