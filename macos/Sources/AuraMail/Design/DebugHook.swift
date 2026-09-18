import SwiftUI

extension View {
    /// Lets the DEBUG snapshot driver poke view-local state (open a sheet, switch a tab). No-op in release builds.
    func debugHook(_ model: AppModel, _ handle: @escaping (String) -> Void) -> some View {
        #if DEBUG
        return onChange(of: model.debugAction) { _, a in if let a { handle(a) } }
        #else
        return self
        #endif
    }
}
