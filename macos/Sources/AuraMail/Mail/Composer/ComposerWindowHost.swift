import SwiftUI

/**
 The composer's own window.

 Holds whatever draft the app currently has open, and closes itself when that draft goes away — so Send, Discard
 and the close button all keep working exactly as they did when this was a sheet, without any of them needing to
 know they are now in a window.
 */
struct ComposerWindowHost: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Group {
            if let draft = model.compose {
                ComposeView(draft: draft)
            } else {
                // Nothing to write: the window closes rather than sitting there empty.
                Color.clear.onAppear { dismiss() }
            }
        }
        .onChange(of: model.compose == nil) { _, gone in if gone { dismiss() } }
    }
}
