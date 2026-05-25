# Repositorio: bodas-infrastructure-iac

## Propósito

Este repositorio contiene la **Infraestructura como Código (IaC)** para el sistema de fotografías de bodas con IA. Utiliza **AWS CDK v2** con **TypeScript** para aprovisionar todos los recursos de AWS necesarios en la nube.

## Posición en la Arquitectura General

Este repositorio es la **capa de infraestructura** que sostiene a los demás repositorios del sistema:

| Repositorio | Descripción | Tecnología |
|-------------|-------------|------------|
| `bodas-frontend` | Aplicación React para invitados | React/Vite → S3 + CloudFront |
| `bodas-backend-core` | API Spring Boot con WebSockets | Spring Boot → ECS Fargate |
| `bodas-workers-serverless` | Worker de moderación IA | Node.js → Lambda + SQS |
| **`bodas-infrastructure-iac`** | **Infraestructura AWS** | **CDK v2 + TypeScript** |

## Recursos que Despliega

### 1. Amazon Cognito
- **User Pool**: `bodas-user-pool` (configurable)
- **App Client**: `bodas-app-client` (con SRP y password auth, sin OAuth)
- Permite registro/login de administradores via email
- Emite JWT para autenticar API calls

### 2. Amazon S3 - Bucket de Fotos
- **Nombre**: `bodas-fotos-storage-{account_id}` (configurable)
- Versionado habilitado
- Cifrado S3 managed
- SSL obligatorio (`enforceSSL: true`)
- Block public access
- CORS configurado para orígenes locales (`localhost:3000`, `localhost:8080`)
- **RemovalPolicy**: `RETAIN` (no se borra al destruir el stack)
- EventBridge habilitado para notificar a Lambda/SQS

### 3. AWS Secrets Manager
- **Secreto**: `bodas/backend/moderation-webhook`
- Contiene una key JSON (`MODERATION_WEBHOOK_SECRET`) generada automáticamente
- Compartido entre Lambda (workers) y Spring Boot (backend) para validar webhooks
- Política de remoção configurable (DESTROY/RETAIN)

### 4. Amazon VPC
- Crea una VPC con subredes públicas y privadas
- NAT Gateway para salida a internet desde subredes privadas
- Zonas de disponibilidad configurables
- **Nota**: La VPC solo se crea si `VPC_AVAILABILITY_ZONES` no está definida; de lo contrario usa las zonas proporcionadas

### 5. Amazon ElastiCache Redis
- **Cluster**: `bodas-pubsub-redis` (configurable)
- **Nodo**: `cache.t4g.micro` (configurable)
- Ubicado en subredes privadas de la VPC
- Security Group permite tráfico solo desde la VPC (puerto 6379)
- Para Pub/Sub en tiempo real (actualización de fotos proyectadas)

### 6. SSM Tunnel Host (EC2)
- Instancia EC2 en subred privada (`t4g.nano` por defecto)
- Role con `AmazonSSMManagedInstanceCore` para conexión SSM
- Permite crear túneles locales hacia Redis desde tu máquina local
- Útil para desarrollo local conectándose a Redis de AWS

## Outputs del Stack

El CDK genera outputs útiles para configurar los otros servicios:

| Output | Descripción | Uso |
|--------|-------------|-----|
| `CognitoIssuerUri` | `https://cognito-idp.{region}.amazonaws.com/{userPoolId}` | Validar JWT en Spring Boot |
| `S3BucketName` | Nombre del bucket de fotos | Guardar fotos via presigned URLs |
| `SecretArn` | ARN del secreto de moderación | Leer el secreto en Lambda/Spring Boot |
| `RedisHost` | Endpoint de Redis (ej: `bodas-pubsub-redis.xxx.cache.amazonaws.com`) | Conexión Pub/Sub |
| `RedisPort` | Puerto de Redis (normalmente `6379`) | Conexión Pub/Sub |
| `VpcId` | ID de la VPC creada | Desplegar ECS Fargate en la misma VPC |
| `SsmTunnelInstanceId` | ID de la instancia EC2 para túneles SSM | Conectar localmente a Redis |

## Variables de Configuración

### Variables Obligatorias
```env
CDK_DEPLOY_ACCOUNT=123456789012      # Cuenta AWS destino
CDK_DEPLOY_REGION=us-east-1          # Región AWS
```

### Variables Opcionales (con valores por defecto)
```env
APP_NAME=bodas
STACK_NAME=BodasInfrastructureIacStack
COGNITO_USER_POOL_NAME=bodas-user-pool
COGNITO_USER_POOL_CLIENT_NAME=bodas-app-client
COGNITO_USER_POOL_REMOVAL_POLICY=DESTROY
COGNITO_USER_POOL_CLIENT_DISABLE_OAUTH=true

VPC_MAX_AZS=2
VPC_AVAILABILITY_ZONES=us-east-1a,us-east-1b
VPC_NAT_GATEWAYS=1

REDIS_CLUSTER_NAME=bodas-pubsub-redis
REDIS_NODE_TYPE=cache.t4g.micro
REDIS_NODE_COUNT=1

CREATE_SSM_TUNNEL_HOST=true
SSM_TUNNEL_HOST_INSTANCE_TYPE=t4g.nano

CREATE_PHOTOS_BUCKET=true
PHOTOS_BUCKET_NAME=bodas-fotos-storage-{account}
PHOTOS_BUCKET_CORS_ALLOWED_ORIGINS=http://localhost:3000,http://localhost:8080

MODERATION_WEBHOOK_SECRET_NAME=bodas/backend/moderation-webhook
MODERATION_WEBHOOK_SECRET_JSON_KEY=MODERATION_WEBHOOK_SECRET
MODERATION_WEBHOOK_SECRET_REMOVAL_POLICY=DESTROY
```

## Flujo de Despliegue

```powershell
# 1. Instalar dependencias
npm install

# 2. Configurar variables de entorno
Copy-Item .env.example .env
# Editar .env con tus valores

# 3. Autenticarse en AWS
aws configure  # o aws sso login --profile <perfil>

# 4. Compilar y validar
npm run build          # Compila TypeScript
npm run synth         # Genera template CloudFormation
npm run diff          # Ver diferencias con lo desplegado

# 5. Bootstrap (solo primera vez)
npx cdk bootstrap aws://$env:CDK_DEPLOY_ACCOUNT/$env:CDK_DEPLOY_REGION

# 6. Desplegar
npx cdk deploy
```

## Seguridad

### Bucket S3
- Bloquea todo acceso público
- Enforce SSL (solo HTTPS)
- Versionado habilitado (recuperación ante errores)
- CORS solo permite orígenes configurados

### Redis
- Solo accesible desde dentro de la VPC
- Security Group permite tráfico solo desde el CIDR de la VPC

### Secrets Manager
- Secreto generado automáticamente con key única
- Compartido entre worker (Lambda) y backend (Spring Boot)

## Conexión Local a Redis

Para desarrollar localmente conectándote a Redis de AWS:

```powershell
# Obtener SsmTunnelInstanceId del output del deploy
aws ssm start-session `
  --target <SsmTunnelInstanceId> `
  --document-name AWS-StartPortForwardingSessionToRemoteHost `
  --parameters "host=<RedisHost>,portNumber=6379,localPortNumber=6379"

# En tu config de Spring Boot:
spring:
  data:
    redis:
      host: localhost
      port: 6379
```

## Destrucción del Stack

```powershell
npx cdk destroy
```

**Importante**: El bucket S3 tiene `RemovalPolicy.RETAIN`, por lo que no se borrará al destruir el stack. Los objetos se preservan.

## Integración con Otros Repositorios

```
┌─────────────────────────────────────────────────────────────────┐
│                        AWS Cloud                                 │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│  ┌──────────────┐    ┌───────────────────┐    ┌─────────────┐  │
│  │   Cognito    │───▶│   ECS Fargate     │◀───│    S3       │  │
│  │  User Pool   │    │   (Spring Boot)   │    │   (fotos)   │  │
│  └──────────────┘    └───────────────────┘    └──────┬──────┘  │
│                              │                        │         │
│                              │                        ▼         │
│                              │                 ┌─────────────┐  │
│                              │                 │    SQS      │  │
│                              │                 └──────┬──────┘  │
│                              │                        │         │
│                              │                        ▼         │
│                              │                 ┌─────────────┐  │
│                              │                 │   Lambda    │  │
│                              │                 │ (Node.js)  │  │
│                              │                 └──────┬──────┘  │
│                              │                        │         │
│                              │                        ▼         │
│                              │                 ┌─────────────┐  │
│                              │                 │Rekognition │  │
│                              │                 └─────────────┘  │
│                              │                                 │
│                              ▼                                 │
│                       ┌─────────────┐                          │
│                       │   Redis     │                          │
│                       │  (ElastiCache)                         │
│                       └─────────────┘                          │
│                                                                  │
└─────────────────────────────────────────────────────────────────┘
                              ▲
                              │
                         Este repositorio
                    (bodas-infrastructure-iac)
                         aprovisiona:
                   • Cognito, S3, Secrets
                   • VPC, Redis, EC2 (SSM)
```

## Archivos Principales

| Archivo | Descripción |
|---------|-------------|
| `lib/bodas-infrastructure-iac-stack.ts` | Stack principal de CDK (recursos AWS) |
| `lib/config.ts` | Configuración desde variables de entorno |
| `bin/bodas-infrastructure-iac.ts` | Punto de entrada de CDK |
| `.env.example` | Plantilla de variables de entorno |
| `cdk.json` | Configuración de CDK |