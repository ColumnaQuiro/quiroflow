import Capacitor
import ProximityReader
import UIKit

// "TapToPayEducation" for the web app (mobile/composables/useTapToPay.ts):
// Apple's own merchant education for Tap to Pay on iPhone -- how to take a
// contactless card, a wallet and a PIN -- through ProximityReaderDiscovery,
// which Apple keeps current and localised for the merchant's region. Apple
// requires it after the merchant accepts the Tap to Pay terms, and somewhere
// to find it again (Tap to Pay on iPhone App Requirements 4.1-4.3, 4.7).
// iOS 18 and later; earlier versions get the app's own words instead.
// Registered in MainViewController -- a plugin in the app's own target. The
// target links ProximityReader weakly (OTHER_LDFLAGS), so iOS 15.0-15.3,
// which predates the framework, still launches.
@objc(TapToPayEducationPlugin)
public class TapToPayEducationPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TapToPayEducationPlugin"
    public let jsName = "TapToPayEducation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "show", returnType: CAPPluginReturnPromise),
    ]

    @objc func available(_ call: CAPPluginCall) {
        if #available(iOS 18.0, *) {
            call.resolve(["available": true])
        } else {
            call.resolve(["available": false])
        }
    }

    @objc func show(_ call: CAPPluginCall) {
        guard #available(iOS 18.0, *) else {
            call.reject("notSupported")
            return
        }
        Task { @MainActor in
            guard let controller = self.bridge?.viewController else {
                call.reject("noViewController")
                return
            }
            do {
                let discovery = ProximityReaderDiscovery()
                let content = try await discovery.content(for: .payment(.howToTap))
                try await discovery.presentContent(content, from: controller)
                call.resolve()
            } catch {
                call.reject(String(describing: error))
            }
        }
    }
}
