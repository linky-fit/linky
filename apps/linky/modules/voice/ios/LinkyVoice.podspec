Pod::Spec.new do |s|
  s.name           = 'LinkyVoice'
  s.version        = '1.0.0'
  s.summary        = 'Linky system calls.'
  s.author         = 'Linky'
  s.homepage       = 'https://linky.fit'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'LinkyDistribution'
  s.dependency 'Expo'
  s.dependency 'EXUpdates'
  s.frameworks     = 'CallKit', 'PushKit', 'AVFoundation'
  s.source_files = '**/*.swift'
end
