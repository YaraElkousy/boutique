
# Online Boutique CI/CD

A CI/CD pipeline for four services of Google's [Online Boutique](https://github.com/GoogleCloudPlatform/microservices-demo).
A `git push` to GitHub is tested, built, scanned, pushed and deployed to a minikube cluster by Jenkins, with no manual steps.

## Architecture

![Architecture diagram](docs/architecture.png)

| Service | Language | Port | Talks to |
|---|---|---|---|
| frontend | Go | 8080 | productcatalogservice, currencyservice, cartservice |
| productcatalogservice | Go | 3550 | none (reads a JSON file) |
| currencyservice | Node.js | 7000 | none (reads a JSON file) |
| cartservice | C# (.NET 10) | 7070 | redis-cart |
| redis-cart | Redis | 6379 | none |

The browser reaches the frontend through an NGINX Ingress at `http://boutique.local`.
The services talk to each other over gRPC using their Kubernetes Service names.

Other Online Boutique services (shipping, checkout, recommendation, ad) are not part of this project, so pages that need them (such as the cart page and checkout) show an error.

## Repository structure

```
boutique/
├── services/
│   ├── frontend/                 # source, Dockerfile, Jenkinsfile
│   ├── productcatalogservice/
│   ├── currencyservice/          # includes the unit test I added (test/)
│   └── cartservice/              # Dockerfile is in src/, tests in tests/
├── k8s/                          # my Kubernetes manifests
└── README.md
```

## Pipeline

![Pipeline diagram](docs/pipeline.png)

Each service has its own Jenkinsfile and Jenkins job. Every pipeline runs these stages:

| Stage | What it does |
|---|---|
| Checkout | Jenkins pulls the code from GitHub |
| Test | Runs the unit tests inside a temporary container (`golang`, `node` or `dotnet/sdk`). The build stops if a test fails. |
| Build image | Builds the Docker image, tagged with the short commit SHA |
| Scan image | Trivy scans the image and fails the build on HIGH or CRITICAL findings |
| Push image | Pushes the image to Docker Hub using Jenkins credentials |
| Deploy | `kubectl set image` rolls out the new tag to minikube |
| Verify | `kubectl rollout status` waits for the rollout and fails if it doesn't finish |

**Trigger:** Poll SCM every 2 minutes. Each job only builds when files in its own service folder change.

## Kubernetes

All manifests are in `k8s/`:

- `namespace.yaml`: the `boutique` namespace
- One file per service (plus `redis-cart.yaml`) with a Deployment and a Service, readiness and liveness probes, resource requests and limits, non-root user and read-only root filesystem
- `ingress.yaml`: exposes the frontend at `boutique.local`
- `networkpolicy.yaml`: denies all traffic in the namespace, then allows only DNS and the needed connections

## How to run

### Requirements
- A Linux VM with Docker (I used 4 CPUs and 10 GB RAM)
- minikube and kubectl
- Jenkins installed on the VM, with the plugins: Pipeline, Git, Docker Pipeline, Kubernetes CLI, Pipeline: Stage View
- Trivy installed on the VM
- A Docker Hub account and a GitHub account

### 1. Start minikube
```bash
minikube start --driver=docker --cpus=4 --memory=6g --cni=calico
minikube addons enable ingress
```
Calico is needed so the NetworkPolicy is actually enforced.

### 2. Deploy the manifests
```bash
kubectl apply -f k8s/
echo "$(minikube ip) boutique.local" | sudo tee -a /etc/hosts
```
The pods show `ImagePullBackOff` until each pipeline has pushed its first image.

### 3. Set up Jenkins
1. Add the `jenkins` user to the docker group: `sudo usermod -aG docker jenkins`
2. Add these credentials (Manage Jenkins → Credentials):

| ID | Kind | Value |
|---|---|---|
| `github` | Username with password | GitHub username + personal access token |
| `dockerhub` | Username with password | Docker Hub username + access token |
| `kubeconfig` | Secret file | output of `kubectl config view --flatten --minify` |

3. Create one Pipeline job per service:
   - Definition: Pipeline script from SCM, repo URL, credentials `github`, branch `*/main`
   - Script Path: `services/<service>/Jenkinsfile`
   - Additional Behaviours → Polling ignores commits in certain paths → Included Regions: `services/<service>/.*`
4. Run each job once with **Build Now** so Jenkins registers the Poll SCM trigger.

### 4. Open the shop
Go to `http://boutique.local`.

### 5. Deploy a change
Edit a file in a service folder and push to `main`. Within about 2 minutes Jenkins starts the pipeline and the new version is deployed automatically.
