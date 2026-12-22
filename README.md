# Online Boutique: from CI/CD to GitOps

A delivery pipeline for four services of Google's [Online Boutique](https://github.com/GoogleCloudPlatform/microservices-demo), running on minikube.
Jenkins does **CI** (test, build, scan, push) and proposes each new image as a **GitOps change**. After the pull request is reviewed and merged, **Argo CD** deploys it. Jenkins never touches the cluster.

**Repositories**
- App repo (this one): source code, Dockerfiles, Jenkinsfiles. `https://github.com/YaraElkousy/boutique`
- GitOps repo: Helm chart, environment values, Argo CD Application. `https://github.com/YaraElkousy/boutique-gitops`

## Architecture

![Architecture diagram](docs/request-flow.png)

| Service | Language | Port | Talks to |
|---|---|---|---|
| frontend | Go | 8080 | productcatalogservice, currencyservice, cartservice |
| productcatalogservice | Go | 3550 | none (reads a JSON file) |
| currencyservice | Node.js | 7000 | none (reads a JSON file) |
| cartservice | C# (.NET 10) | 7070 | redis-cart |
| redis-cart | Redis | 6379 | none |

The browser reaches the frontend through an NGINX Ingress at `http://boutique.local`. Services talk over gRPC using their Kubernetes Service names. NetworkPolicies deny all traffic and allow only DNS and the connections above (enforced by Calico).

Services not in this project (shipping, checkout, recommendation, ad) are not deployed, so pages that need them (cart page, checkout) show an error.

## Release flow

![GitOps pipeline diagram](docs/gitops-pipeline.png)

1. A push to `services/<svc>/` in the app repo triggers that service's Jenkins job (Poll SCM, every 2 minutes).
2. Jenkins runs: **Test** → **Build image** (tag = short source commit SHA) → **Trivy scan** (fails on HIGH/CRITICAL) → **Push** to Docker Hub.
3. **GitOps update:** Jenkins clones the GitOps repo, changes one image line on a new branch `deploy/<svc>-<sha>`, and pushes it. The commit message includes the full source commit ID.
4. A person opens and reviews the pull request (one changed line) and merges it. **This is the approval.**
5. Argo CD sees the new commit on `main`, renders the Helm chart and syncs automatically. Kubernetes performs a rolling update.

**Jenkins-to-GitOps handoff:** Jenkins stops at proposing the change in Git. It has no deploy, verify or rollback stage and no cluster credentials. Argo CD is the only component that changes the cluster.

| Service | What Jenkins changes in the GitOps repo |
|---|---|
| frontend | `frontend.imageOverride` in `environments/dev/day2-values.yaml` |
| productcatalogservice, currencyservice, cartservice | the `image:` line in their file under `charts/boutique-day2/files/` |

## Important files

**App repo**
```
services/<svc>/Jenkinsfile       # CI pipeline + GitOps update stage
services/<svc>/Dockerfile        # cartservice: services/cartservice/src/Dockerfile
services/currencyservice/.trivyignore   # reviewed, documented exceptions
services/frontend/templates/     # frontend HTML (used for the release demo)
k8s/                             # original phase-1 manifests (kept for reference)
```

**GitOps repo**
```
charts/boutique-day2/files/          # the Kubernetes manifests (Deployments, Services, Ingress, NetworkPolicies)
charts/boutique-day2/templates/      # renders the files, with the frontend overrides
environments/dev/day2-values.yaml    # frontend replicas and image override
argocd/applications/day2-helm.yaml   # the Argo CD Application (auto-sync, self-heal, prune off)
```

## Setup

**Requirements:** Linux VM with Docker (4 CPUs, 10 GB RAM), minikube, kubectl, Helm, Argo CD CLI, Jenkins (Pipeline, Git, Docker Pipeline plugins), Trivy, Docker Hub and GitHub accounts.

1. **Cluster:**
   ```bash
   minikube start --driver=docker --cpus=4 --memory=6g --cni=calico
   minikube addons enable ingress
   echo "$(minikube ip) boutique.local" | sudo tee -a /etc/hosts
   ```
2. **Argo CD:** install it in the `argocd` namespace, log in, then connect the repo and create the Application:
   ```bash
   argocd repo add https://github.com/YaraElkousy/boutique-gitops.git
   kubectl apply -f argocd/applications/day2-helm.yaml
   ```
3. **Jenkins credentials** (Manage Jenkins → Credentials), never stored in Git:

   | ID | Kind | Used for |
   |---|---|---|
   | `github` | Username + token | checkout of the app repo |
   | `dockerhub` | Username + token | pushing images |
   | `gitops-token` | Username + fine-grained token (Contents: read/write on boutique-gitops) | pushing the GitOps branch |

4. **Jenkins jobs:** one Pipeline job per service, "Pipeline script from SCM", Script Path `services/<svc>/Jenkinsfile`, Included Regions `services/<svc>/.*`.

## Verify a release

1. Push a change under `services/frontend/`. Jenkins starts with "Started by an SCM change".
2. Check the new tag on Docker Hub, then review and merge the `deploy/frontend-<sha>` pull request.
3. In Argo CD: **Synced** to the merge commit and **Healthy**.
4. Check the running image and rollout:
   ```bash
   kubectl -n boutique get deploy frontend -o wide
   kubectl -n boutique rollout status deployment/frontend
   ```
5. Open `http://boutique.local` and check the change.

## Recover from a failed release

A bad image tag in Git is applied by Argo (Synced) but the new pod fails (ImagePullBackOff); the old pods keep serving.
1. Inspect the failing pod's events in the Argo UI, or with `kubectl -n boutique describe pod <pod>`.
2. Revert the faulty GitOps commit (Revert button on the PR, or `git revert <sha>` and push).
3. Argo syncs the revert commit and restores the previous image. Check with the commands above.

Self-heal only fixes live drift against Git. A mistake in Git is fixed by correcting Git.
