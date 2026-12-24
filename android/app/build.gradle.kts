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
        // From 37 on, Android blocks the home network until the app asks for ACCESS_LOCAL_NETWORK while running.
        // Without that request every connection times out, so add it before raising this.
        //noinspection OldTargetApi
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            optimization.enable = true
            // The key every Android SDK makes for itself. This app is not in a store, so whoever builds it signs it.
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    testOptions.unitTests.isIncludeAndroidResources = true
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
    testImplementation("org.robolectric:robolectric:4.18.1")
}
