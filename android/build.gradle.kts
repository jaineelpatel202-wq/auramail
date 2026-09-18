plugins {
    id("com.android.application") version "8.11.1" apply false
    id("org.jetbrains.kotlin.android") version "2.2.0" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.0" apply false
    id("org.jetbrains.kotlin.plugin.serialization") version "2.2.0" apply false
    // Applied by :app only when app/google-services.json exists (see app/build.gradle.kts).
    id("com.google.gms.google-services") version "4.4.3" apply false
}
