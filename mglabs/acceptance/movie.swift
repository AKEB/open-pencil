import AVFoundation
import Foundation

let scale = CommandLine.arguments.contains("--4k") ? 6 : 1
for file in CommandLine.arguments.dropFirst() where file != "--4k" {
    let asset = AVURLAsset(url: URL(fileURLWithPath: file))
    let video = asset.tracks(withMediaType: .video)[0]
    let audio = asset.tracks(withMediaType: .audio)[0]
    let reader = try AVAssetReader(asset: asset)
    let frames = AVAssetReaderTrackOutput(track: video, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    let samples = AVAssetReaderTrackOutput(track: audio, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false])
    reader.add(frames)
    reader.add(samples)
    guard reader.startReading() else {print(reader.error as Any);exit(1)}
    var count=0
    var points=[UInt8]()
    while let buffer=frames.copyNextSampleBuffer(){
        let image=CMSampleBufferGetImageBuffer(buffer)!
        CVPixelBufferLockBaseAddress(image,.readOnly)
        let bytes=CVPixelBufferGetBaseAddress(image)!.assumingMemoryBound(to: UInt8.self)
        points.append(bytes[60*scale*4+2])
        CVPixelBufferUnlockBaseAddress(image,.readOnly)
        count+=1
    }
    var loud=false,quiet=true
    while let buffer=samples.copyNextSampleBuffer(){
        let time=CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        let block=CMSampleBufferGetDataBuffer(buffer)!
        let size=CMBlockBufferGetDataLength(block)
        var pcm=[Int16](repeating:0,count:size/2)
        _=pcm.withUnsafeMutableBytes{ CMBlockBufferCopyDataBytes(block, atOffset:0,dataLength:size,destination:$0.baseAddress!) }
        let peak=pcm.map{abs(Int($0))}.max() ?? 0
        if time>0.32 && time<0.49 && peak>2000 {loud=true}
        if (time<0.14 || time>0.69) && peak>500 {quiet=false}
    }
    let d=asset.duration.seconds
    print(file,video.naturalSize,video.nominalFrameRate,count,d,points.first ?? 0,points.last ?? 0,loud,quiet,reader.status.rawValue)
    if !(reader.status == .completed && count==60 && abs(d-1)<0.06 && video.naturalSize == CGSize(width:640*scale,height:360*scale) && abs(video.nominalFrameRate-60)<0.5 && points.first!<40 && points.last!>220 && loud && quiet) {exit(1)}
}
