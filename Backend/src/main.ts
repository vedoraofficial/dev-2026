import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  // Production security checks
  if (process.env.NODE_ENV === 'production') {
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret || jwtSecret === 'supersecretjwtkey_change_in_production' || jwtSecret.length < 32) {
      throw new Error(
        'CRITICAL SECURITY ERROR: Insecure or default JWT_SECRET configured in production. ' +
        'Please supply a cryptographically strong secret of at least 32 characters in .env.',
      );
    }

    const requiredPaymentVars = [
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
      ...(process.env.ENABLE_PAYOUTS === 'true' ? ['RAZORPAY_ACCOUNT_NUMBER'] : []),
      'RAZORPAY_WEBHOOK_SECRET',
    ];
    const missingVars = requiredPaymentVars.filter((v) => !process.env[v] || process.env[v]!.trim() === '');
    if (missingVars.length > 0) {
      throw new Error(
        `CRITICAL PAYMENT CONFIGURATION ERROR: Missing required production payment variables: ${missingVars.join(', ')}. ` +
        'Production payments, payouts, and penny drop verification cannot run securely without these credentials.',
      );
    }
  }

  const port = process.env.PORT ?? 3000;

  // Restrict CORS origins (support custom frontend domains via CORS_ORIGIN or default to local dev)
  const defaultLocalOrigins = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:8000',
    'http://127.0.0.1:8000',
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
  ];

  const envOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
    : [];

  const allowedOrigins = Array.from(new Set([...defaultLocalOrigins, ...envOrigins]));

  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow non-browser requests (supertest, mobile apps, curl, webhooks)
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
        return callback(null, true);
      }

      // In non-production environments, allow any localhost or 127.0.0.1 port (e.g. Swagger UI, Vite dynamic ports)
      const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (process.env.NODE_ENV !== 'production' && isLocalhost) {
        return callback(null, true);
      }

      callback(new Error(`Origin ${origin} not allowed by CORS policy`));
    },
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  });

  // All routes are prefixed with /api (e.g. /api/auth/login, /api/wallet)
  app.setGlobalPrefix('api', {
    exclude: [], // Add paths to exclude if needed
  });
  
  // Enable global validation for our DTOs (e.g. @IsEmail, @IsNotEmpty)
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // Set up Swagger UI
  const config = new DocumentBuilder()
    .setTitle('VEDORA API')
    .setDescription('The Vedora Backend API documentation')
    .setVersion('1.0')
    .addBearerAuth() // Gives us the 'Authorize' button for JWTs
    .build();
    
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  await app.listen(port);
}
void bootstrap();
