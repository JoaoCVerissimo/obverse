plugins {
    id("com.android.application")
}

android {
    namespace = "app.obverse"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.obverse"
        // Older phones no longer get updates to the browser engine that draws the pages.
        minSdk = 29
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
    }
}

dependencies {
    implementation("androidx.activity:activity:1.13.1")
    implementation("androidx.core:core:1.20.0")
    // Reading the code: CameraX for the picture, ZXing for what it says. Neither needs Google Play.
    implementation("androidx.camera:camera-camera2:1.7.0")
    implementation("androidx.camera:camera-lifecycle:1.7.0")
    implementation("androidx.camera:camera-view:1.7.0")
    implementation("com.google.zxing:core:3.6.0")
    testImplementation("junit:junit:4.13.2")
}
