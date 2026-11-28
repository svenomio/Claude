plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }
android {
    namespace = "at.govee.h5075test"
    compileSdk = 35
    defaultConfig { applicationId = "at.govee.h5075test"; minSdk = 26; targetSdk = 35; versionCode = 1; versionName = "0.1" }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
kotlin { jvmToolchain(17) }
