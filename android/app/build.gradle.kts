plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.otp2clip.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.otp2clip.app"
        minSdk = 26
        // targetSdk 34：Android 15+ 对 dataSync 前台服务有 6 小时/日配额（仅 target>=35 强制），
        // 常驻收码场景刻意停留在 34 保证全天监听；上架 Play 前再升级并改用 WorkManager 常轮询方案。
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(project(":core"))
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
}
