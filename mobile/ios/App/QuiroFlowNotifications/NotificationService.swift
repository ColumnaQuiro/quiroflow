import Intents
import UIKit
import UserNotifications

// The face of whoever wrote, as the notification's icon: an Inbox message
// shows the patient or lead the way a messaging app shows the person, with
// QuiroFlow's icon in the corner (iOS puts it there; it cannot be removed).
// On a phone more than one login uses, the clinic's logo sits on the face,
// top left, so the account is told apart without reading
// (server/utils/pushMessage.ts sends what to draw; the canvas is
// "Notificaciones de varias cuentas", option B).
//
// It is a Communication Notification: an INSendMessageIntent with the sender
// as an INPerson, donated, and the content updated from it. The app target
// carries the com.apple.developer.usernotifications.communication
// entitlement and lists INSendMessageIntent in NSUserActivityTypes; without
// those iOS keeps the plain notification, which is also what goes out
// whenever anything here fails or the extension runs out of time.
final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttempt: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            finish(request.content)
            return
        }
        bestAttempt = content
        let info = content.userInfo
        guard let initial = info["senderInitial"] as? String, !initial.isEmpty else {
            finish(content)
            return
        }
        let accountName = (info["accountName"] as? String) ?? ""
        let accountInitial = (info["accountInitial"] as? String) ?? String(accountName.prefix(1)).uppercased()
        let conversation = (info["key"] as? String) ?? content.threadIdentifier

        let urls = [
            (info["senderPhotoUrl"] as? String).flatMap(URL.init(string:)),
            accountName.isEmpty ? nil : (info["accountLogoUrl"] as? String).flatMap(URL.init(string:)),
        ]
        ImageLoader.load(urls) { [weak self] images in
            guard let self else { return }
            let account = accountName.isEmpty ? nil : AvatarRenderer.Account(initial: accountInitial, logo: images[1])
            let avatar = AvatarRenderer.render(initial: initial, photo: images[0], account: account)
            self.finish(Self.fromPerson(content, conversation: conversation, avatar: avatar) ?? content)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let bestAttempt { finish(bestAttempt) }
    }

    private func finish(_ content: UNNotificationContent) {
        guard let handler = contentHandler else { return }
        contentHandler = nil
        handler(content)
    }

    private static func fromPerson(_ content: UNMutableNotificationContent, conversation: String, avatar: UIImage?) -> UNNotificationContent? {
        guard let png = avatar?.pngData() else { return nil }
        let image = INImage(imageData: png)
        let id = conversation.isEmpty ? content.title : conversation
        let sender = INPerson(
            personHandle: INPersonHandle(value: id, type: .unknown),
            nameComponents: nil,
            displayName: content.title,
            image: image,
            contactIdentifier: nil,
            customIdentifier: id
        )
        let intent = INSendMessageIntent(
            recipients: nil,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: nil,
            conversationIdentifier: id,
            serviceName: nil,
            sender: sender,
            attachments: nil
        )
        intent.setImage(image, forParameterNamed: \.sender)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        interaction.donate(completion: nil)
        return try? content.updating(from: intent)
    }
}

// The patient's photo and the clinic's logo, both from public buckets, in
// whatever time the extension has. A missing or slow one is drawn as an
// initial instead.
enum ImageLoader {
    static func load(_ urls: [URL?], completion: @escaping ([UIImage?]) -> Void) {
        var images = [UIImage?](repeating: nil, count: urls.count)
        let group = DispatchGroup()
        let lock = NSLock()
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 8
        config.timeoutIntervalForResource = 10
        let session = URLSession(configuration: config)
        for (index, url) in urls.enumerated() {
            guard let url else { continue }
            group.enter()
            session.dataTask(with: url) { data, _, _ in
                let image = data.flatMap(UIImage.init(data:))
                lock.lock()
                images[index] = image
                lock.unlock()
                group.leave()
            }.resume()
        }
        group.notify(queue: .main) {
            session.finishTasksAndInvalidate()
            completion(images)
        }
    }
}

// What iOS shows is cut to a circle, so everything is drawn inside one: the
// person in a circle a little smaller than the image and, where the account
// is named, its logo in a rounded square over the person's top left -- the
// rounded square for an account, the circle for a person, as everywhere in
// the app.
enum AvatarRenderer {
    struct Account {
        let initial: String
        let logo: UIImage?
    }

    private static let size: CGFloat = 180
    private static let ink = UIColor(red: 0x22 / 255, green: 0x25 / 255, blue: 0x2F / 255, alpha: 1)
    private static let faceGrey = UIColor(red: 0xDC / 255, green: 0xDE / 255, blue: 0xE4 / 255, alpha: 1)

    static func render(initial: String, photo: UIImage?, account: Account?) -> UIImage? {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format)
        return renderer.image { _ in
            let face = account == nil
                ? CGRect(x: 0, y: 0, width: size, height: size)
                : CGRect(x: 34, y: 34, width: 146, height: 146)
            drawFace(in: face, initial: initial, photo: photo)
            if let account {
                drawAccount(in: CGRect(x: 28, y: 28, width: 62, height: 62), account: account)
            }
        }
    }

    private static func drawFace(in rect: CGRect, initial: String, photo: UIImage?) {
        let circle = UIBezierPath(ovalIn: rect)
        if let photo {
            UIGraphicsGetCurrentContext()?.saveGState()
            circle.addClip()
            photo.draw(in: aspectFill(photo.size, into: rect))
            UIGraphicsGetCurrentContext()?.restoreGState()
            return
        }
        faceGrey.setFill()
        circle.fill()
        drawLetter(initial, in: rect, size: rect.width * 0.44, color: ink)
    }

    private static func drawAccount(in rect: CGRect, account: Account) {
        let radius = rect.width * 0.28
        // A white edge, so the square reads as lying on the face.
        UIColor.white.setFill()
        UIBezierPath(roundedRect: rect.insetBy(dx: -5, dy: -5), cornerRadius: radius + 5).fill()
        let square = UIBezierPath(roundedRect: rect, cornerRadius: radius)
        if let logo = account.logo {
            // The square takes the logo's own background, so a logo drawn on
            // a colour (a dark green square) fills it edge to edge instead of
            // sitting in a white frame. White when the logo is transparent.
            (LogoBackground.colour(of: logo) ?? UIColor.white).setFill()
            square.fill()
            UIGraphicsGetCurrentContext()?.saveGState()
            square.addClip()
            logo.draw(in: aspectFit(logo.size, into: rect.insetBy(dx: 5, dy: 5)))
            UIGraphicsGetCurrentContext()?.restoreGState()
            return
        }
        ink.setFill()
        square.fill()
        drawLetter(account.initial, in: rect, size: rect.width * 0.46, color: .white)
    }

    private static func drawLetter(_ letter: String, in rect: CGRect, size: CGFloat, color: UIColor) {
        let text = NSAttributedString(string: String(letter.prefix(1)), attributes: [
            .font: UIFont.systemFont(ofSize: size, weight: .medium),
            .foregroundColor: color,
        ])
        let bounds = text.size()
        text.draw(at: CGPoint(x: rect.midX - bounds.width / 2, y: rect.midY - bounds.height / 2))
    }

    private static func aspectFill(_ image: CGSize, into rect: CGRect) -> CGRect {
        guard image.width > 0, image.height > 0 else { return rect }
        let scale = max(rect.width / image.width, rect.height / image.height)
        let w = image.width * scale, h = image.height * scale
        return CGRect(x: rect.midX - w / 2, y: rect.midY - h / 2, width: w, height: h)
    }

    private static func aspectFit(_ image: CGSize, into rect: CGRect) -> CGRect {
        guard image.width > 0, image.height > 0 else { return rect }
        let scale = min(rect.width / image.width, rect.height / image.height)
        let w = image.width * scale, h = image.height * scale
        return CGRect(x: rect.midX - w / 2, y: rect.midY - h / 2, width: w, height: h)
    }
}

// The colour a logo is drawn on, read from its four corners: the logo is
// shrunk to a small bitmap and each corner pixel read. Only when all four are
// opaque and nearly the same colour is that the background; a transparent
// logo, or one whose corners disagree (artwork reaching the edge), has none,
// and the caller keeps white.
enum LogoBackground {
    private static let side = 24
    private static let tolerance = 24 // of 255, per channel

    static func colour(of image: UIImage) -> UIColor? {
        guard let rgba = cornerPixels(of: image) else { return nil }
        guard rgba.allSatisfy({ $0[3] >= 250 }) else { return nil }
        for channel in 0..<3 {
            let values = rgba.map { Int($0[channel]) }
            guard let low = values.min(), let high = values.max(), high - low <= tolerance else { return nil }
        }
        func mean(_ channel: Int) -> CGFloat {
            CGFloat(rgba.reduce(0) { $0 + Int($1[channel]) }) / CGFloat(rgba.count) / 255
        }
        return UIColor(red: mean(0), green: mean(1), blue: mean(2), alpha: 1)
    }

    static func cornerPixels(of image: UIImage) -> [[UInt8]]? {
        guard let cg = image.cgImage else { return nil }
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        let drawn: Bool = pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(
                data: buffer.baseAddress,
                width: side,
                height: side,
                bitsPerComponent: 8,
                bytesPerRow: side * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ) else { return false }
            context.interpolationQuality = .medium
            context.draw(cg, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard drawn else { return nil }
        let last = side - 1
        return [(0, 0), (last, 0), (0, last), (last, last)].map { x, y in
            let i = (y * side + x) * 4
            return Array(pixels[i..<(i + 4)])
        }
    }
}
