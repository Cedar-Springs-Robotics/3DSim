# Multi-stage JDK 17 build and headless runtime for WPILib MAXSwerve 50 Hz NT4 simulation
FROM eclipse-temurin:17-jdk-jammy AS builder

WORKDIR /app

# Copy Gradle wrapper and build config first for layer caching
COPY gradlew gradlew.bat build.gradle settings.gradle wpilib.json ./
COPY gradle ./gradle
COPY .wpilib ./.wpilib
RUN chmod +x gradlew

# Copy Java sources and build fat JAR + extract desktop JNI native libraries
COPY src ./src
RUN ./gradlew --no-daemon jar extractReleaseNative

FROM eclipse-temurin:17-jre-jammy AS runtime

WORKDIR /app

COPY --from=builder /app/build/libs/wpi_robot.jar /app/wpi_robot.jar
COPY --from=builder /app/build/jni/release /app/jni

ENV SIM_HEADLESS=true \
    SIM_AUTO_ENABLE=true \
    NT_BIND_ADDRESS="" \
    NT4_PORT=5810 \
    NT3_PORT=1735 \
    NT_PERSIST_FILE=/tmp/networktables.json

EXPOSE 5810 1735

ENTRYPOINT ["java", "-Djava.library.path=/app/jni", "-jar", "/app/wpi_robot.jar"]
