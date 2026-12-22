import AVFoundation
import Foundation

// Compare the first audible sample with the cue placed 760 ms before the end.
func timing(_ start: Double, _ end: Double, _ tone: Double, _ duration: Double) -> Bool {
    let cueMs=1000*(tone-start-duration)+760
    let endMs=1000*(end-start+1.0/60-duration)
    print("cueErrorMs",cueMs,"videoDurationErrorMs",endMs)
    return abs(cueMs)<60 && abs(endMs)<60
}
func sampleTime(_ pcm: [Int16], _ time: Double, _ frames: Int, _ rate: Double) -> Double? {
    guard frames > 0, pcm.count >= frames, pcm.count % frames == 0, rate > 0,
          let first = pcm.firstIndex(where: {abs(Int($0)) > 2000}) else {return nil}
    return time + Double(first/(pcm.count/frames))/rate
}
if CommandLine.arguments.contains("--simulate") {
    // A stereo sample starts 10 ms into the final buffer. The movie starts at a nonzero PTS.
    let pcm=[Int16](repeating:0,count:960)+[0,5000]
    guard let cue=sampleTime(pcm,31.23,481,48000),
          timing(2,32-1.0/60,cue,30),
          !timing(2,32-1.0/60,cue+0.100,30),
          !timing(2,31.85,cue,30),
          sampleTime([0,0],0,1,48000)==nil else {exit(1)}
    print("PASS simulated cue, late tone, short video and silence")
    exit(0)
}
let seconds = CommandLine.arguments.contains("--long") ? 30 : 1
let scale = CommandLine.arguments.contains("--4k") ? 6 : 1
for file in CommandLine.arguments.dropFirst() where file != "--4k" && file != "--long" {
    let asset = AVURLAsset(url: URL(fileURLWithPath: file))
    let video = asset.tracks(withMediaType: .video)[0]
    let audio = asset.tracks(withMediaType: .audio)[0]
    let reader = try AVAssetReader(asset: asset)
    let frames = AVAssetReaderTrackOutput(track: video, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    let samples = AVAssetReaderTrackOutput(track: audio, outputSettings: [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false])
    reader.add(frames)
    reader.add(samples)
    guard reader.startReading() else {print(reader.error as Any);exit(1)}
    var firstFrame: Double?
    var lastFrame: Double?
    var onset: Double?
    var count=0
    var points=[UInt8]()
    while let buffer=frames.copyNextSampleBuffer(){
        let pts=CMSampleBufferGetPresentationTimeStamp(buffer).seconds
        if firstFrame == nil { firstFrame=pts }
        if let previous=lastFrame, pts <= previous { print("Non-monotonic frames");exit(1) }
        lastFrame=pts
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
        if onset == nil {
            let frames=CMSampleBufferGetNumSamples(buffer)
            guard frames>0,pcm.count%frames==0,let desc=CMSampleBufferGetFormatDescription(buffer),let fmt=CMAudioFormatDescriptionGetStreamBasicDescription(desc) else {exit(1)}
            onset=sampleTime(pcm,time,frames,fmt.pointee.mSampleRate)
        }
        let relative = time - Double(seconds - 1)
        if relative>0.32 && relative<0.49 && peak>2000 {loud=true}
        if (relative<0.14 || relative>0.69) && peak>500 {quiet=false}
    }
    guard let start=firstFrame,let end=lastFrame,let tone=onset else {exit(1)}
    guard timing(start,end,tone,Double(seconds)) else {exit(1)}
    let d=asset.duration.seconds
    print(file,video.naturalSize,video.nominalFrameRate,count,d,points.first ?? 0,points.last ?? 0,loud,quiet,reader.status.rawValue)
    if !(reader.status == .completed && count==60*seconds && abs(d-Double(seconds))<0.06 && video.naturalSize == CGSize(width:640*scale,height:360*scale) && abs(video.nominalFrameRate-60)<0.5 && points.first!<40 && points.last!>220 && loud && quiet) {exit(1)}
}
