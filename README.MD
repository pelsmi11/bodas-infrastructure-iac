# Bodas Infrastructure IaC

Infraestructura AWS para la aplicacion Bodas usando AWS CDK v2 con TypeScript.

## Recursos

- Amazon Cognito User Pool y App Client.
- Amazon S3 Bucket para fotos.
- AWS Secrets Manager para el secreto compartido de moderacion.
- Amazon VPC para recursos privados.
- Amazon ElastiCache Redis para Pub/Sub.

## Requisitos

- Node.js y npm.
- AWS CLI configurado.
- Permisos AWS para crear recursos de CDK, Cognito, S3 y Secrets Manager.

Instalar dependencias:

```powershell
npm install
```

## Configuracion

Crear el archivo local de variables de entorno:

```powershell
Copy-Item .env.example .env
```

Editar `.env` con tu cuenta, region y valores del ambiente:

```env
CDK_DEPLOY_ACCOUNT=123456789012
CDK_DEPLOY_REGION=us-east-1
APP_NAME=bodas
STACK_NAME=BodasInfrastructureIacStack
```

El archivo `.env` no debe subirse al repositorio. La plantilla segura es `.env.example`.

Para Redis Pub/Sub, los valores por defecto crean una VPC en 2 zonas de disponibilidad, 1 NAT Gateway y 1 nodo Redis `cache.t4g.micro`. `VPC_AVAILABILITY_ZONES` define las zonas reales; `VPC_MAX_AZS` solo se usa para construir un valor por defecto si no defines esa lista.

```env
VPC_MAX_AZS=2
VPC_AVAILABILITY_ZONES=us-east-1a,us-east-1b
VPC_NAT_GATEWAYS=1
REDIS_CLUSTER_NAME=bodas-pubsub-redis
REDIS_NODE_TYPE=cache.t4g.micro
REDIS_NODE_COUNT=1
CREATE_SSM_TUNNEL_HOST=true
SSM_TUNNEL_HOST_INSTANCE_TYPE=t4g.nano
```

## Login En AWS

### Opcion 1: AWS CLI con access keys

```powershell
aws configure
```

Validar la identidad activa:

```powershell
aws sts get-caller-identity
```

### Opcion 2: AWS SSO

Configurar un perfil SSO:

```powershell
aws configure sso
```

Iniciar sesion:

```powershell
aws sso login --profile <nombre-del-perfil>
```

Usar ese perfil en la terminal:

```powershell
$env:AWS_PROFILE="<nombre-del-perfil>"
```

Validar la identidad:

```powershell
aws sts get-caller-identity --profile <nombre-del-perfil>
```

## Configurar CDK

Antes del primer despliegue en una cuenta/region, inicializar el bootstrap de CDK:

```powershell
npx cdk bootstrap aws://$env:CDK_DEPLOY_ACCOUNT/$env:CDK_DEPLOY_REGION
```

Si usas un perfil especifico:

```powershell
npx cdk bootstrap aws://$env:CDK_DEPLOY_ACCOUNT/$env:CDK_DEPLOY_REGION --profile <nombre-del-perfil>
```

## Validar El Codigo

Compilar TypeScript:

```powershell
npm run build
```

Generar el template CloudFormation sin desplegar:

```powershell
npm run synth
```

Ver diferencias contra lo desplegado en AWS:

```powershell
npm run diff
```

Con perfil AWS:

```powershell
npx cdk diff --profile <nombre-del-perfil>
```

## Crear La Infraestructura

Desplegar el stack:

```powershell
npx cdk deploy
```

Con perfil AWS:

```powershell
npx cdk deploy --profile <nombre-del-perfil>
```

Aceptar aprobaciones IAM automaticamente, si aplica:

```powershell
npx cdk deploy --require-approval never
```

### Si El Bucket Ya Existe

Los nombres de buckets S3 son globales. Si el bucket ya existe antes de este stack, configura `.env` asi:

```env
CREATE_PHOTOS_BUCKET=false
PHOTOS_BUCKET_NAME=<nombre-del-bucket-existente>
```

Con esa configuracion CDK referencia el bucket existente usando `s3.Bucket.fromBucketName(...)` y ya no intenta crearlo.

Nota: cuando `CREATE_PHOTOS_BUCKET=false`, este stack no administra propiedades del bucket existente como CORS, versionado, cifrado o politica de borrado. Esas propiedades deben configurarse en el bucket ya creado, o el bucket debe importarse formalmente a CloudFormation si quieres que CDK lo administre.

## Borrar La Infraestructura

El bucket de fotos esta protegido con `RemovalPolicy.RETAIN` en el codigo. Eso significa que `cdk destroy` elimina los recursos del stack, pero conserva el bucket S3 y sus objetos.

Eliminar el stack:

```powershell
npx cdk destroy
```

Con perfil AWS:

```powershell
npx cdk destroy --profile <nombre-del-perfil>
```

Sin pedir confirmacion interactiva:

```powershell
npx cdk destroy --force
```

Importante: los demas recursos respetan sus variables `*_REMOVAL_POLICY`. Para ambientes productivos se recomienda usar `RETAIN` tambien en Cognito y Secrets Manager.

## Variables Disponibles

| Variable | Descripcion | Ejemplo |
| --- | --- | --- |
| `CDK_DEPLOY_ACCOUNT` | Cuenta AWS destino. | `123456789012` |
| `CDK_DEPLOY_REGION` | Region AWS destino. | `us-east-1` |
| `APP_NAME` | Prefijo base para nombres por defecto. | `bodas` |
| `STACK_NAME` | Nombre del stack CDK. | `BodasInfrastructureIacStack` |
| `COGNITO_USER_POOL_NAME` | Nombre del User Pool. | `bodas-user-pool` |
| `COGNITO_USER_POOL_CLIENT_NAME` | Nombre del cliente Cognito. | `bodas-app-client` |
| `COGNITO_USER_POOL_REMOVAL_POLICY` | Politica al borrar el stack. | `DESTROY` o `RETAIN` |
| `COGNITO_USER_POOL_CLIENT_DISABLE_OAUTH` | Desactiva OAuth Hosted UI. | `true` |
| `VPC_MAX_AZS` | Cantidad usada para construir AZs por defecto si no defines `VPC_AVAILABILITY_ZONES`. | `2` |
| `VPC_AVAILABILITY_ZONES` | Zonas de disponibilidad usadas por la VPC. | `us-east-1a,us-east-1b` |
| `VPC_NAT_GATEWAYS` | Cantidad de NAT Gateways para subredes privadas con salida a internet. | `1` |
| `REDIS_CLUSTER_NAME` | Nombre del cluster Redis para Pub/Sub. | `bodas-pubsub-redis` |
| `REDIS_NODE_TYPE` | Tipo de nodo de ElastiCache. | `cache.t4g.micro` |
| `REDIS_NODE_COUNT` | Cantidad de nodos Redis. | `1` |
| `CREATE_SSM_TUNNEL_HOST` | Crea una EC2 privada administrada por SSM para tuneles locales. | `true` |
| `SSM_TUNNEL_HOST_INSTANCE_TYPE` | Tipo de instancia para el host de tunel. | `t4g.nano` |
| `CREATE_PHOTOS_BUCKET` | Crea el bucket o referencia uno existente. | `true` |
| `PHOTOS_BUCKET_NAME` | Nombre del bucket de fotos. | `bodas-fotos-storage-123456789012` |
| `PHOTOS_BUCKET_CORS_ALLOWED_ORIGINS` | Origenes CORS separados por coma. | `http://localhost:5173,https://bodas.aws.pelsmi11.website` |
| `HOSTED_ZONE_ID` | Zona publica existente de Route 53 (se importa, no se crea). | requerido |
| `HOSTED_ZONE_NAME` | Nombre de la zona. | `aws.pelsmi11.website` |
| `APP_SUBDOMAIN` / `ORIGIN_SUBDOMAIN` | Subdominios del sitio (CloudFront) y del origen (ALB). | `bodas` / `origin` |
| `ORIGIN_VERIFY_SECRET` | Secreto compartido CloudFront -> ALB (cabecera `X-Origin-Verify`). Generar con `openssl rand -hex 24`. | requerido |
| `CLOUDFRONT_PREFIX_LIST_ID` | Lista de prefijos administrada `com.amazonaws.global.cloudfront.origin-facing`. | `pl-3b927c52` |
| `FRONTEND_BUCKET_NAME` | Bucket privado del frontend. | `bodas-frontend-<account>` |
| `CREATE_BACKEND_COMPUTE` | Crea ECS Fargate + ALB para el backend (la imagen se construye desde `../bodas-backend-core`). `false` levanta solo VPC/Redis/tunel. | `true` |
| `DB_URL` | JDBC URL de Neon, solo host/db/sslmode. Nunca `user=`/`password=` (la password vive en SSM `/bodas/backend/spring.datasource.password`). | requerido si hay computo |
| `DB_USERNAME` | Rol de Postgres de la aplicacion. | requerido si hay computo |
| `MODERATION_WEBHOOK_SECRET_NAME` | Nombre del secret en Secrets Manager. | `bodas/backend/moderation-webhook` |
| `MODERATION_WEBHOOK_SECRET_JSON_KEY` | Key JSON generada dentro del secret. | `MODERATION_WEBHOOK_SECRET` |
| `MODERATION_WEBHOOK_SECRET_REMOVAL_POLICY` | Politica al borrar el secret. | `DESTROY` o `RETAIN` |

## Flujo Recomendado

```powershell
npm install
Copy-Item .env.example .env
aws configure
aws sts get-caller-identity
npm run build
npm run synth
npx cdk bootstrap aws://$env:CDK_DEPLOY_ACCOUNT/$env:CDK_DEPLOY_REGION
npm run diff
npx cdk deploy
```

## Outputs Para La Aplicacion

Despues del deploy, CDK imprime outputs utiles para Spring Boot:

| Output | Uso |
| --- | --- |
| `CognitoIssuerUri` | Issuer URI para validar JWT de Cognito. |
| `S3BucketName` | Bucket de fotos. |
| `SecretArn` | ARN del secret de moderacion. |
| `RedisHost` | Host privado de Redis para Pub/Sub. |
| `RedisPort` | Puerto de Redis, normalmente `6379`. |
| `VpcId` | VPC donde viven Redis y futuros servicios privados. |
| `SsmTunnelInstanceId` | EC2 privada usada como salto para tuneles SSM. |

Redis queda dentro de subredes privadas. Tu aplicacion Spring Boot debe correr dentro de la misma VPC, por ejemplo en ECS Fargate, para poder conectarse al `RedisHost`.

## Tunel Local A Redis Con SSM

Si quieres consumir Redis de AWS desde tu maquina local, primero despliega el stack y copia el output `SsmTunnelInstanceId`.

Iniciar el tunel:

```powershell
aws ssm start-session `
  --target <SsmTunnelInstanceId> `
  --document-name AWS-StartPortForwardingSessionToRemoteHost `
  --parameters "host=<RedisHost>,portNumber=6379,localPortNumber=6379" `
  --profile bodas-dev
```

Mientras esa terminal siga abierta, tu Spring Boot local debe apuntar a Redis como si fuera local:

```yaml
spring:
  data:
    redis:
      host: localhost
      port: 6379
```
