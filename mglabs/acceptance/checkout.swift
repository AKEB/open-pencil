
@MainActor func verifyCheckout() {
    let renderer = ImageRenderer(content: SelectedLayer())
    guard let image = renderer.cgImage else { fatalError("missing checkout") }
    precondition(image.width == 320 && image.height == 60)
    let bitmap = NSBitmapImageRep(cgImage: image)
    precondition(bitmap.colorAt(x: 0, y: 0)!.alphaComponent < 0.1)
    var ink = 0
    for y in 0..<60 {
        for x in 0..<320 {
            if let c = bitmap.colorAt(x:x,y:y)?.usingColorSpace(.sRGB), c.redComponent > 0.8 && c.alphaComponent > 0.9 { ink += 1 }
        }
    }
    precondition(ink > 50)
    print("Checkout rendered 320x60 with rounded corners and", ink, "bright pixels")
}
verifyCheckout()
