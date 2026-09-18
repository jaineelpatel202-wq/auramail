import SwiftUI

enum SettingsGroupId: String, CaseIterable {
    case account, mail, personalize, intelligence, connections, security, admin
    var label: String {
        switch self {
        case .account: return "Account"
        case .mail: return "Mail"
        case .personalize: return "Personalize"
        case .intelligence: return "Intelligence"
        case .connections: return "Connections"
        case .security: return "Security"
        case .admin: return "Administration"
        }
    }
}

/// Every settings page. Copy mirrors client/src/features/settings/meta.ts.
enum SettingsSection: String, CaseIterable, Identifiable {
    case profile, accounts, signatures, filters, labels, reading, sending, sync, appearance, notifications, ai, spam, integrations, security, devices, users, data
    var id: String { rawValue }

    var label: String {
        switch self {
        case .profile: return "Profile & password"
        case .accounts: return "Linked accounts"
        case .signatures: return "Signatures"
        case .filters: return "Automated filters"
        case .labels: return "Labels & favourites"
        case .reading: return "Reading"
        case .sending: return "Sending"
        case .sync: return "Sync"
        case .appearance: return "Theme & colors"
        case .notifications: return "Notifications"
        case .ai: return "Private AI"
        case .spam: return "Spam protection"
        case .integrations: return "Calendar & cloud"
        case .security: return "Encryption"
        case .devices: return "Devices & app lock"
        case .users: return "Users"
        case .data: return "Data management"
        }
    }

    var blurb: String {
        switch self {
        case .profile: return "Your name, sign-in email and password."
        case .accounts: return "Connect IMAP/SMTP mailboxes, check their connection and manage their folders."
        case .signatures: return "Create multiple signatures per account — paste or write raw HTML and preview it live."
        case .filters: return "Rules that sort new mail automatically while it syncs — e.g. “if the sender is X, move it to folder Y”."
        case .labels: return "Tag mail across every account, and choose what’s pinned at the top of the sidebar."
        case .reading: return "How messages behave when you open and read them."
        case .sending: return "Undo send, default account and reply behaviour."
        case .sync: return "How much mail new accounts download and how often AuraMail checks for more."
        case .appearance: return "Make AuraMail yours — light or dark, accent color, glass and text size."
        case .notifications: return "Choose when and how AuraMail lets you know about new mail."
        case .ai: return "Local-only AI for drafting, suggestions and summaries. Your mail never leaves your machines."
        case .spam: return "Keep junk out of your inbox with an on-device classifier."
        case .integrations: return "Connect Google, Microsoft and Dropbox for calendar events and cloud attachments."
        case .security: return "End-to-end encryption with OpenPGP, on top of AES-256 encryption at rest."
        case .devices: return "See where you’re signed in, sign other devices out, and lock AuraMail on this Mac."
        case .users: return "Create sign-in details for other people. Every user gets fully separate, encrypted data."
        case .data: return "Flush stored data so you can start fresh with your own configuration."
        }
    }

    var symbol: String {
        switch self {
        case .profile: return "person.fill"
        case .accounts: return "tray.2.fill"
        case .signatures: return "signature"
        case .filters: return "line.3.horizontal.decrease"
        case .labels: return "tag.fill"
        case .reading: return "envelope.open.fill"
        case .sending: return "paperplane.fill"
        case .sync: return "arrow.triangle.2.circlepath"
        case .appearance: return "paintpalette.fill"
        case .notifications: return "bell.badge.fill"
        case .ai: return "sparkles"
        case .spam: return "exclamationmark.shield.fill"
        case .integrations: return "calendar.badge.plus"
        case .security: return "lock.fill"
        case .devices: return "laptopcomputer.and.iphone"
        case .users: return "person.2.fill"
        case .data: return "cylinder.split.1x2.fill"
        }
    }

    var tint: (String, String) {
        switch self {
        case .profile: return ("9ca3af", "6b7280")
        case .accounts: return ("4aa3ff", "0a6cff")
        case .signatures: return ("ffb340", "ff8a00")
        case .filters: return ("8583ff", "5856d6")
        case .labels: return ("34d399", "059669")
        case .reading: return ("4fd1e5", "0fa3b8")
        case .sending: return ("5ad97a", "27a148")
        case .sync: return ("60a5fa", "2563eb")
        case .appearance: return ("ff7ab8", "b04fe0")
        case .notifications: return ("ff6b6b", "ff3b30")
        case .ai: return ("b794ff", "7c3aed")
        case .spam: return ("ffc53d", "ff9500")
        case .integrations: return ("5ac8fa", "0a84ff")
        case .security: return ("8e8e93", "48484a")
        case .devices: return ("5eead4", "0d9488")
        case .users: return ("6aa5ff", "3a6fd8")
        case .data: return ("ff8595", "e11d48")
        }
    }

    var group: SettingsGroupId {
        switch self {
        case .profile: return .account
        case .accounts, .signatures, .filters, .labels, .reading, .sending, .sync: return .mail
        case .appearance, .notifications: return .personalize
        case .ai, .spam: return .intelligence
        case .integrations: return .connections
        case .security, .devices: return .security
        case .users, .data: return .admin
        }
    }

    var keywords: String {
        switch self {
        case .profile: return "name email password change role login security account me sign out"
        case .accounts: return "imap smtp gmail outlook yahoo icloud add account mailbox folders sync server host port password app password test connection"
        case .signatures: return "signature html sign off footer default reply"
        case .filters: return "rules filter move folder sender automatic sort label category forward divert"
        case .labels: return "labels tags favourites favorites sidebar pinned colour color"
        case .reading: return "mark as read open unread conversation thread remote images privacy follow-up body paper"
        case .sending: return "undo send delay reply all default account from encrypt compose"
        case .sync: return "sync download days poll interval minutes initial"
        case .appearance: return "theme dark light mode color accent backdrop glass density compact font size motion appearance"
        case .notifications: return "notifications push sound alert preview calendar"
        case .ai: return "ai ollama llm model local private assistant writing suggestions tone cache lm studio openai"
        case .spam: return "spam junk phishing filter sensitivity"
        case .integrations: return "google calendar drive microsoft outlook onedrive dropbox oauth integrations cloud storage"
        case .security: return "pgp openpgp gpg encryption keys public private e2e end-to-end sign security fingerprint"
        case .devices: return "devices sessions signed in sign out other browsers phone touch id lock password inactive"
        case .users: return "users admin create login people team role disable reset password"
        case .data: return "flush delete reset clear data cache wipe start over sign out"
        }
    }

    var adminOnly: Bool { self == .users }

    func matches(_ q: String) -> Bool {
        let words = q.lowercased().split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return true }
        let hay = "\(label) \(blurb) \(keywords) \(group.label)".lowercased()
        return words.allSatisfy { hay.contains($0) }
    }
}
