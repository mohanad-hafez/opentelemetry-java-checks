'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const ROOT='/var/lib/controlled-k3s-private-v1',DATA='/srv/dev-disk-by-uuid-controlled-v1',SNAPSHOT='20261201T000000Z';
function generate(pub,client){assert(pub.startsWith('/tmp/gh-aw/k3s-controlled-v1/'));assert(client.startsWith('/tmp/gh-aw/k3s-controlled-v1/'));const control=require('./control-address.cjs').load(pub+'/CONTROL-ADDRESS.json');const key=fs.readFileSync(ROOT+'/ssh_key.pub','utf8').trim(),hostPrivate=fs.readFileSync(ROOT+'/guest_host_key','utf8'),hostPublic=fs.readFileSync(ROOT+'/guest_host_key.pub','utf8').trim();
 const sources='deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/'+SNAPSHOT+'/ noble main universe\ndeb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/'+SNAPSHOT+'/ noble-updates main universe\ndeb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://snapshot.ubuntu.com/ubuntu/'+SNAPSHOT+'/ noble-security main universe\n';
 fs.writeFileSync(ROOT+'/snapshot.list',sources,{flag:'wx'});
 const headscale={server_url:control.control_url,listen_addr:'0.0.0.0:8080',metrics_listen_addr:'127.0.0.1:19090',grpc_listen_addr:'127.0.0.1:15043',grpc_allow_insecure:false,noise:{private_key_path:ROOT+'/headscale/noise.key'},prefixes:{v4:'100.64.0.0/10',v6:'fd7a:115c:a1e0::/48',allocation:'sequential'},derp:{server:{enabled:true,region_id:999,region_code:'owned',region_name:'Owned isolated test',stun_listen_addr:'0.0.0.0:3478',private_key_path:ROOT+'/headscale/derp.key',automatically_add_embedded_derp_region:true},urls:[],paths:[],auto_update_enabled:false},database:{type:'sqlite',sqlite:{path:ROOT+'/headscale/db.sqlite',write_ahead_log:true}},unix_socket:ROOT+'/headscale/admin.sock',unix_socket_permission:'0700',tls_cert_path:ROOT+'/server.crt',tls_key_path:ROOT+'/server.key',log:{format:'json',level:'warn'},policy:{mode:'file',path:ROOT+'/policy.json'},dns:{magic_dns:false,base_domain:'owned.invalid',override_local_dns:false,nameservers:{global:[],split:{}},search_domains:[],extra_records:[]},disable_check_updates:true,ephemeral_node_inactivity_timeout:'30m'};
 fs.writeFileSync(ROOT+'/headscale.json',JSON.stringify(headscale,null,2),{flag:'wx'});fs.writeFileSync(ROOT+'/policy.json',JSON.stringify({tagOwners:{'tag:guest':['guestowner@'],'tag:client':['clientowner@']},acls:[{action:'accept',src:['tag:client'],dst:['tag:guest:22']}]},null,2),{flag:'wx'});
 const guestSetup=`#!/bin/bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get -o Dir::Etc::sourcelist=/etc/controlled-snapshot.list -o Dir::Etc::sourceparts=- update
apt-get -o Dir::Etc::sourcelist=/etc/controlled-snapshot.list -o Dir::Etc::sourceparts=- install -y --no-install-recommends iptables=1.8.10-3ubuntu2 conntrack=1:1.4.8-1ubuntu1 socat=1.8.0.0-4ubuntu0.1 psmisc=23.7-1build1 curl=8.5.0-2ubuntu10.16
blkid /dev/vdb || mkfs.ext4 -F /dev/vdb
mkdir -p ${DATA}
mount /dev/vdb ${DATA}
mkdir -p ${DATA}/k3s/agent/images /opt/controlled /etc/rancher/k3s
curl -fsS http://10.0.2.2/assets/k3s -o /usr/local/bin/k3s
echo 'f95350e3997165974d1d1406f01aabaf869aed7ca790cc2d83a92a82f26a06c5  /usr/local/bin/k3s' | sha256sum -c -
chmod 0755 /usr/local/bin/k3s
curl -fsS http://10.0.2.2/assets/k3s-images.tar.gz -o ${DATA}/k3s/agent/images/k3s-airgap-images-amd64.tar.gz
echo '499d7fb0b2eab200e9bf9b3935ce787a7fa0597933dce25ad091703933d6ecc8  ${DATA}/k3s/agent/images/k3s-airgap-images-amd64.tar.gz' | sha256sum -c -
curl -fsS http://10.0.2.2/assets/tailscale.tgz -o /opt/controlled/tailscale.tgz
echo 'c61bad47c11647b579c15906dabdd20b58252e826306b6415a04fca78d14bedb  /opt/controlled/tailscale.tgz' | sha256sum -c -
tar -xzf /opt/controlled/tailscale.tgz --strip-components=1 -C /opt/controlled
systemctl daemon-reload
systemctl start tailscaled
systemctl start k3s
touch /var/lib/controlled-ready
`;
 const cloud={hostname:'controlled-k3s-guest',manage_etc_hosts:false,ssh_pwauth:false,disable_root:true,users:[{name:'ubuntu',lock_passwd:true,sudo:'ALL=(ALL) NOPASSWD:ALL',shell:'/bin/bash',ssh_authorized_keys:[key]}],ssh_keys:{ed25519_private:hostPrivate,ed25519_public:hostPublic},write_files:[{path:'/etc/controlled-snapshot.list',content:sources},{path:'/etc/hosts',append:true,content:'\n10.0.2.2 host.docker.internal\n'},{path:'/usr/local/share/ca-certificates/owned-control.crt',content:fs.readFileSync(pub+'/ca.crt','utf8')},{path:'/etc/systemd/system/k3s.service',content:'[Unit]\nAfter=network-online.target\nWants=network-online.target\n[Service]\nType=notify\nDelegate=yes\nKillMode=process\nLimitNOFILE=1048576\nExecStart=/usr/local/bin/k3s server --data-dir='+DATA+'/k3s\nRestart=no\nTimeoutStartSec=300\n[Install]\nWantedBy=multi-user.target\n'},{path:'/etc/systemd/system/tailscaled.service',content:'[Unit]\nAfter=network-online.target\n[Service]\nEnvironment=TS_NO_LOGS_NO_SUPPORT=true\nExecStart=/opt/controlled/tailscaled --state=/var/lib/tailscale.state --socket=/run/tailscale.sock\nRestart=no\n'},{path:'/opt/owned-setup.sh',permissions:'0700',content:guestSetup}],runcmd:[['update-ca-certificates'],['bash','/opt/owned-setup.sh']]};
 fs.writeFileSync(ROOT+'/user-data','#cloud-config\n'+JSON.stringify(cloud,null,2)+'\n',{flag:'wx'});fs.writeFileSync(ROOT+'/meta-data','instance-id: controlled-k3s-v1\nlocal-hostname: controlled-k3s-guest\n',{flag:'wx'});fs.writeFileSync(ROOT+'/bootstrap_known_hosts','[127.0.0.1]:2222 '+hostPublic+'\n',{flag:'wx'});fs.writeFileSync(pub+'/known_hosts','100.64.0.1 '+hostPublic+'\n',{flag:'wx'});
}
if(require.main===module)generate(process.argv[2],process.argv[3]);module.exports={generate,ROOT,DATA,SNAPSHOT};
